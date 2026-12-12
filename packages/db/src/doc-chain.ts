/**
 * doc-chain.ts — the DB-bound half of the signed-document hash chain
 * (migration 078, H4). Pure SHA-256 math lives in @tenant-hub/audit's
 * doc-chain.ts; this file composes those helpers with a Queryable so the
 * web app can APPEND to and VERIFY the chain for a tenant.
 *
 * Why this lives in packages/db: writing to document_hash_chain is a DB
 * write, and H2 says every write goes through packages/db. The web route
 * calls `appendDocumentHash` with the file bytes it just stored; this file
 * deals with the prev_hash lookup, the row insert, and reading back the
 * chain for verification.
 */
import { computeChainHash, sha256Hex, verifyChainPure, GENESIS_HASH } from "@tenant-hub/audit";
import type { AppendToChainRequest, DocumentHashChainEntry } from "@tenant-hub/validation";
import { db, type Queryable } from "./pool";

/** Row shape as it comes back from Postgres. */
interface Row {
  id: string;
  tenant_id: string;
  file_id: string;
  file_kind: string;
  content_sha256: string;
  prev_hash: string;
  chain_hash: string;
  sequence: number;
  created_at: string;
  created_by: string | null;
}

/**
 * Append a new link to a tenant's signed-document hash chain.
 *
 * `contentBytesOrSha256` accepts either the raw file bytes (preferred — the
 * caller usually has them in hand from the upload) or a pre-computed
 * lowercase hex SHA-256. A 64-char hex string is treated as the hash; any
 * other string, Uint8Array or ArrayBuffer is hashed here.
 *
 * Idempotent: if a link for this (tenant_id, file_id) already exists, the
 * existing row is returned instead of inserting a duplicate — re-posting the
 * same file after a retry does not break the chain.
 */
export async function appendDocumentHash(
  input: AppendToChainRequest & { content?: ArrayBuffer | Uint8Array | string; createdBy?: string | null; client?: Queryable },
  bytesOrHash?: ArrayBuffer | Uint8Array | string,
): Promise<DocumentHashChainEntry> {
  const client = input.client ?? db();

  // Normalise the content hash.
  const raw = input.content ?? bytesOrHash ?? input.content_sha256;
  const content_sha256 = isSha256Hex(raw)
    ? raw.toLowerCase()
    : raw !== undefined
      ? await sha256Hex(raw)
      : input.content_sha256.toLowerCase();

  // Idempotency: one link per (tenant_id, file_id). If the same file is
  // re-uploaded (same file_id) we hand back the recorded link.
  const existing = await client.query<Row>(
    "SELECT * FROM document_hash_chain WHERE tenant_id = $1 AND file_id = $2 LIMIT 1",
    [input.tenant_id, input.file_id],
  );
  if (existing.rows[0]) return rowToEntry(existing.rows[0]);

  // Previous link = latest chain_hash for this tenant, or the tenant's
  // signature hash if no links exist yet, or GENESIS when neither is set.
  const last = await client.query<{ chain_hash: string; sequence: number }>(
    "SELECT chain_hash, sequence FROM document_hash_chain WHERE tenant_id = $1 ORDER BY sequence DESC LIMIT 1",
    [input.tenant_id],
  );
  let prev_hash: string;
  let nextSequence: number;
  if (last.rows[0]) {
    prev_hash = last.rows[0].chain_hash;
    nextSequence = last.rows[0].sequence + 1;
  } else {
    const t = await client.query<{ tenant_signature_hash: string | null }>(
      "SELECT tenant_signature_hash FROM tenants WHERE id = $1",
      [input.tenant_id],
    );
    prev_hash = t.rows[0]?.tenant_signature_hash ?? GENESIS_HASH;
    nextSequence = 1;
  }

  const chain_hash = await computeChainHash(prev_hash, content_sha256);

  const inserted = await client.query<Row>(
    `INSERT INTO document_hash_chain
       (tenant_id, file_id, file_kind, content_sha256, prev_hash, chain_hash, sequence, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [input.tenant_id, input.file_id, input.file_kind, content_sha256, prev_hash, chain_hash, nextSequence, input.createdBy ?? null],
  );
  return rowToEntry(inserted.rows[0]!);
}

/**
 * Read every link in a tenant's chain and recompute each chain_hash.
 * Returns the entries alongside the verdict so the UI can show the table
 * without a second round-trip.
 */
export async function verifyDocumentChain(
  tenantId: string,
  opts: { client?: Queryable } = {},
): Promise<{ valid: boolean; brokenAt?: number; entries: DocumentHashChainEntry[] }> {
  const client = opts.client ?? db();
  const r = await client.query<Row>(
    "SELECT * FROM document_hash_chain WHERE tenant_id = $1 ORDER BY sequence ASC",
    [tenantId],
  );
  const entries = r.rows.map(rowToEntry);
  const verdict = await verifyChainPure(entries.map((e) => ({
    prev_hash: e.prev_hash,
    content_sha256: e.content_sha256,
    chain_hash: e.chain_hash,
    sequence: e.sequence,
  })));
  return { ...verdict, entries };
}

function rowToEntry(row: Row): DocumentHashChainEntry {
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    file_id: row.file_id,
    file_kind: row.file_kind,
    content_sha256: row.content_sha256,
    prev_hash: row.prev_hash,
    chain_hash: row.chain_hash,
    sequence: Number(row.sequence),
    created_at: typeof row.created_at === "string" ? row.created_at : new Date(row.created_at as unknown as string).toISOString(),
    created_by: row.created_by,
  };
}

function isSha256Hex(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{64}$/i.test(v);
}
