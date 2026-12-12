/**
 * sync-failure.ts — `writeAudit` for silent failures (167, F2).
 *
 * Before 167, the sessions↔diary sync blocks caught every error with
 * `catch {}` and moved on. A write that quietly stopped working was
 * invisible — the user's session committed, the diary row never appeared,
 * and nothing in the audit log said so.
 *
 * `writeAudit` inserts a chained audit_logs row describing the failure so
 * a review of the audit log makes the hiccup visible. It extends the
 * record's own hash chain (same math as writeWithAudit) so the chain
 * integrity invariant still holds — a sync-failure link is just another
 * link, action = "UPDATE" (the enum has no bespoke kind; the `summary`
 * and payload identify it as a sync event). The helper is best-effort:
 * if even the audit insert fails, we console.error and return — we were
 * already in a cleanup path.
 */
import { buildAuditRecord, GENESIS_HASH } from "@tenant-hub/audit";
import { db, type Queryable } from "./pool";

export interface AuditEventInput {
  /** The subject record this event relates to. Writes to its chain. */
  tenantId: string;
  /** Short identifier of the event ("sessions_diary_sync", "webhook_dispatch"). */
  kind: string;
  /** One-line human summary; ends up in record_snapshot.summary. */
  summary: string;
  /** Freeform structured detail (error message, ids, state). */
  payload?: Record<string, unknown>;
  /** Actor, if the catch runs inside a request handler. */
  userId?: string | null;
  userName?: string | null;
  userRole?: string | null;
  /** The record this is "about" — a sessions row id or a diary entry id. */
  recordId?: string | null;
  /** The table name to associate with the audit row. Defaults to "__sync_failure". */
  tableName?: string;
  /** Test seam; defaults to the process-wide db(). */
  client?: Queryable;
}

/**
 * Append a silent-failure audit event. Never throws — if the DB is also
 * unreachable we log to stderr and return (the alternative is for the
 * handler to 500 after it already committed its happy-path work).
 */
export async function writeAudit(input: AuditEventInput): Promise<void> {
  const client = input.client ?? db();
  const tableName = input.tableName ?? "__sync_failure";
  const recordId = input.recordId ?? input.tenantId;

  try {
    const timestamp = new Date().toISOString();

    // Previous link for the chain: the latest audit row for this record_id
    // (so a sync-failure entry extends the real record's chain instead of
    // starting a new one). Falls back to GENESIS for records with no prior
    // audit entries.
    const prevR = await client.query<{ blockchain_hash: string }>(
      "SELECT blockchain_hash FROM audit_logs WHERE record_id = $1 ORDER BY created_at DESC LIMIT 1",
      [recordId],
    );
    const prev = prevR.rows[0]?.blockchain_hash ?? GENESIS_HASH;

    // Build the record snapshot the audit row carries.
    const record_snapshot = {
      kind: input.kind,
      summary: input.summary,
      ...(input.payload ?? {}),
    };

    const audit = await buildAuditRecord(
      {
        table_name: tableName,
        record_id: recordId,
        action: "UPDATE",
        payload: record_snapshot,
        user_id: input.userId ?? "",
        user_name: input.userName ?? "system",
        user_role: input.userRole ?? "system",
        prev_hash: prev,
        tenant_id: input.tenantId,
      },
      timestamp,
    );

    await client.query(
      `INSERT INTO audit_logs
         (tenant_id, action, table_name, record_id, user_id, user_name, user_role,
          prev_hash, blockchain_hash, record_snapshot, created_at)
       VALUES ($1, 'UPDATE', $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
      [
        input.tenantId,
        tableName,
        recordId,
        input.userId || null,
        input.userName ?? "system",
        input.userRole ?? "system",
        audit.prev_hash,
        audit.hash,
        JSON.stringify(record_snapshot),
        timestamp,
      ],
    );
  } catch (err) {
    // We were already in a cleanup path; don't rethrow. Make it visible in
    // the process logs so Railway stream search finds it.
    console.error("[writeAudit] failed to record silent failure", { input, err });
  }
}
