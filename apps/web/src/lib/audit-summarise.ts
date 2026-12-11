/**
 * 159 — turn raw audit rows into day-grouped, human-readable summaries for
 * the "What the system did" page. Pure functions only (no React, no fetch) so
 * it is trivially testable; see audit-summarise.test.ts for the coverage.
 *
 * The idea: a row in audit_logs (one write, hashed and chained) reads as a
 * developer log line — timestamp, table, action, hash. Readers who are not
 * developers want "1 tenant placed, 3 documents filed, 2 consents signed"
 * for the day. summariseRows() groups by day, then by (table, action) and
 * writes one short sentence per bucket, falling back to a generic form for
 * tables we have not costed individually.
 */

export interface AuditRow {
  id: string;
  created_at: string;
  action: string;
  table_name: string;
  user_name: string | null;
  tenant_id: string | null;
  blockchain_hash: string | null;
  record_snapshot: unknown;
}

export interface DayGroup {
  /** ISO date key, e.g. "2026-12-10" — stable for React keys. */
  dateKey: string;
  /** Human label: "Today &mdash; 11 Dec", "Yesterday &mdash; 10 Dec", or "Tue 09 Dec". */
  label: string;
  /** Rows on this day, newest first. */
  rows: AuditRow[];
  /** One-sentence summaries ("1 tenant placed", "3 documents filed"...). */
  sentences: string[];
}

function toDateKey(iso: string): string {
  // audit timestamps are ISO UTC; slice(0,10) is good enough for day grouping.
  return (iso || "").slice(0, 10);
}

function labelFor(dateKey: string, today: Date): string {
  const t = new Date(today);
  t.setHours(0, 0, 0, 0);
  const todayKey = toIsoDay(t);
  const yesterday = new Date(t);
  yesterday.setDate(t.getDate() - 1);
  const yKey = toIsoDay(yesterday);
  const d = new Date(`${dateKey}T00:00:00`);
  const short = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  if (dateKey === todayKey) return `Today — ${short}`;
  if (dateKey === yKey) return `Yesterday — ${short}`;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });
}

function toIsoDay(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function get<T = unknown>(obj: unknown, key: string): T | undefined {
  if (obj && typeof obj === "object") {
    const v = (obj as Record<string, unknown>)[key];
    return v as T | undefined;
  }
  return undefined;
}

function tenantName(snapshot: unknown): string | null {
  const full = get<unknown>(snapshot, "full_name") ?? get<unknown>(snapshot, "name") ?? get<unknown>(snapshot, "tenant_name");
  if (typeof full === "string" && full.trim()) return full.trim();
  const first = get<unknown>(snapshot, "first_name") ?? get<unknown>(snapshot, "firstname");
  const last = get<unknown>(snapshot, "surname") ?? get<unknown>(snapshot, "last_name");
  const parts = [first, last].filter((p): p is string => typeof p === "string" && !!p.trim());
  return parts.length ? parts.join(" ") : null;
}

function plural(n: number, singular: string, pluralForm?: string): string {
  if (n === 1) return `1 ${singular}`;
  return `${n} ${pluralForm ?? singular + "s"}`;
}

/**
 * Bucket this day's rows into one-sentence summaries. The order of the
 * `consume` calls is the order sentences will appear — tenants/placements
 * first, then paperwork, then ops.
 */
function sentencesFor(rows: AuditRow[]): string[] {
  const byTable: Record<string, AuditRow[]> = {};
  for (const r of rows) (byTable[r.table_name] ||= []).push(r);

  const out: string[] = [];
  const consume = (keys: string[], fn: (rs: AuditRow[]) => string | string[] | null) => {
    const matched: AuditRow[] = [];
    for (const k of keys) {
      const got = byTable[k];
      if (got) {
        matched.push(...got);
        delete byTable[k];
      }
    }
    if (matched.length === 0) return;
    const result = fn(matched);
    if (!result) return;
    if (Array.isArray(result)) out.push(...result.filter(Boolean));
    else out.push(result);
  };

  // Placements — tenancies CREATE deserves the richest sentence (name →
  // Room X, Property) because that is the headline event of the day.
  consume(["tenancies"], (rs) => {
    const creates = rs.filter((r) => r.action === "CREATE");
    const updates = rs.filter((r) => r.action === "UPDATE");
    const parts: string[] = [];
    if (creates.length) {
      const first = creates[0]?.record_snapshot ?? null;
      const room = get<string>(first, "room_ref") ?? get<string>(first, "room_number") ?? get<string>(first, "unit_ref");
      const property = get<string>(first, "property_address") ?? get<string>(first, "property_name") ?? get<string>(first, "address");
      const name = tenantName(first);
      let detail = "";
      if (creates.length === 1) {
        if (name && room && property) detail = ` (${name} → Room ${room}, ${property})`;
        else if (name && property) detail = ` (${name} → ${property})`;
        else if (name) detail = ` (${name})`;
      }
      parts.push(`${plural(creates.length, "tenant placed", "tenants placed")}${detail}`);
    }
    if (updates.length) parts.push(`${plural(updates.length, "tenancy record")} edited`);
    return parts;
  });

  consume(["tenants"], (rs) => {
    const creates = rs.filter((r) => r.action === "CREATE");
    const updates = rs.filter((r) => r.action === "UPDATE");
    const archives = rs.filter((r) => r.action === "DELETE");
    const parts: string[] = [];
    if (creates.length) {
      const nm = creates.length === 1 ? tenantName(creates[0]?.record_snapshot ?? null) : null;
      parts.push(`${plural(creates.length, "tenant")} added${nm ? ` (${nm})` : ""}`);
    }
    if (updates.length) {
      const fields = new Set<string>();
      for (const u of updates) {
        for (const key of ["referral_source", "room_number", "status", "archived_at", "stage"]) {
          if (get(u.record_snapshot, key) !== undefined && get(u.record_snapshot, key) !== null) fields.add(key);
        }
      }
      const fieldNote = fields.size ? ` (incl. ${Array.from(fields).map((f) => f.replace(/_/g, " ")).join(", ")})` : "";
      parts.push(`${plural(updates.length, "tenant record")} edited${fieldNote}`);
    }
    if (archives.length) parts.push(`${plural(archives.length, "tenant record")} archived`);
    return parts;
  });

  consume(["tenant_consents", "consents"], (rs) => {
    const types = new Set<string>();
    for (const r of rs) {
      const t = get<string>(r.record_snapshot, "consent_type") ?? get<string>(r.record_snapshot, "kind") ?? get<string>(r.record_snapshot, "type");
      if (t && typeof t === "string") types.add(t);
    }
    const note = types.size ? ` (${Array.from(types).join(", ")})` : "";
    return `${plural(rs.length, "consent")} signed${note}`;
  });

  consume(["tenant_forms", "signup_forms"], (rs) => `${plural(rs.length, "form")} saved`);
  consume(["tenant_documents"], (rs) => `${plural(rs.length, "document")} filed against a tenant`);
  consume(["property_documents"], (rs) => `${plural(rs.length, "document")} filed against a property`);
  consume(["documents"], (rs) => `${plural(rs.length, "document")} uploaded`);
  consume(["sessions", "support_sessions"], (rs) => `${plural(rs.length, "support session")} logged`);
  consume(["diary_entries", "diary"], (rs) => `${plural(rs.length, "diary entry", "diary entries")} added`);
  consume(["maintenance_tickets"], (rs) => `${plural(rs.length, "repair ticket")} raised`);
  consume(["dispatch_jobs"], (rs) => `${plural(rs.length, "contractor job")} dispatched`);
  consume(["rent_payments"], (rs) => `${plural(rs.length, "rent payment")} posted`);
  consume(["service_charges"], (rs) => `${plural(rs.length, "service charge")} recorded`);
  consume(["compliance_alerts"], (rs) => `${plural(rs.length, "compliance alert")} raised`);
  consume(["regulation_items"], (rs) => `${plural(rs.length, "regulation update")} filed`);
  consume(["notifications"], (rs) => `${plural(rs.length, "notification")} sent`);
  consume(["properties"], (rs) => {
    const c = rs.filter((r) => r.action === "CREATE").length;
    const u = rs.length - c;
    const parts: string[] = [];
    if (c) parts.push(`${plural(c, "property", "properties")} added`);
    if (u) parts.push(`${plural(u, "property record", "property records")} edited`);
    return parts;
  });
  consume(["units", "rooms"], (rs) => `${plural(rs.length, "room record")} changed`);
  consume(["landlords"], (rs) => `${plural(rs.length, "landlord record")} changed`);
  consume(["leads"], (rs) => `${plural(rs.length, "lead")} updated`);
  consume(["id_checks"], (rs) => `${plural(rs.length, "ID check")} recorded`);
  consume(["profiles"], (rs) => `${plural(rs.length, "user profile")} changed`);

  // Everything we have not costed individually — nicely formatted fallback so
  // nothing disappears from the day's write count.
  for (const t of Object.keys(byTable)) {
    const rs = byTable[t];
    if (!rs) continue;
    const nice = t.replace(/_/g, " ");
    out.push(`${plural(rs.length, nice + " record")} changed`);
  }

  return out;
}

/**
 * Group audit rows by day, newest-day first. Each group carries its own
 * rows and a list of short human sentences. `today` is injectable so tests
 * do not depend on the clock.
 */
export function summariseRows(rows: AuditRow[], today: Date = new Date()): DayGroup[] {
  const buckets = new Map<string, AuditRow[]>();
  for (const r of rows) {
    const key = toDateKey(r.created_at);
    if (!key) continue;
    const arr = buckets.get(key) ?? [];
    arr.push(r);
    buckets.set(key, arr);
  }
  const keys = Array.from(buckets.keys()).sort((a, b) => (a < b ? 1 : -1));
  return keys.map((k) => {
    const dayRows = (buckets.get(k) ?? []).slice().sort((a, b) => {
      if (a.created_at === b.created_at) return 0;
      return a.created_at < b.created_at ? 1 : -1;
    });
    return {
      dateKey: k,
      label: labelFor(k, today),
      rows: dayRows,
      sentences: sentencesFor(dayRows),
    };
  });
}
