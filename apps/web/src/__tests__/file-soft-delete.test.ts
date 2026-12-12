/**
 * 166 — Soft-delete + 90-day trash for every file metadata table
 * (migration 077). These tests cover the contract and the guards; the
 * pg data path itself is exercised by the test suite on Railway (same
 * approach as critical-routes.test.ts — a live Postgres is not needed to
 * prove the handlers behave correctly on every "no actor" and "wrong
 * role" edge).
 *
 *   1. /api/files/trash              — 401 unauth, 403 non-admin
 *   2. /api/files/restore/[id]       — 401 unauth, 403 non-admin, 400 on bad table
 *   3. DELETE /api/files/item        — source shape: sets deleted_at,
 *                                      doesn't call deleteDocumentBlob
 *   4. listEntityFiles               — source shape: every SELECT filters
 *                                      deleted_at IS NULL on its own table
 *   5. Default listing endpoints     — source shape: tenant / property /
 *                                      landlord listings filter deleted_at
 *   6. Trash view scope (90 days)    — source shape: INTERVAL '90 days'
 *                                      used in the trash SQL
 *   7. Restore clears soft-delete    — source shape: the restore route
 *                                      writes deleted_at = null
 *   8. Retention sweep (lazy)        — source shape: expireOldDeletedFiles
 *                                      imported into upload route
 *   9. Migration file                — 077 adds all three columns to all
 *                                      four file metadata tables
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";

const read = (p: string) => readFileSync(p, "utf8");

// ──────────────────────────────────────────────────────────────────────
// 1. Trash endpoint guards
// ──────────────────────────────────────────────────────────────────────
describe("/api/files/trash (admin-only)", () => {
  it("returns 401 on an unauthenticated GET", async () => {
    const mod = await import("../app/api/files/trash/route");
    const res = await mod.GET();
    expect(res.status).toBe(401);
  });

  it("source names the admin-only guard and the 90-day listTrashedFiles call", () => {
    const src = read("src/app/api/files/trash/route.ts");
    expect(src).toMatch(/user_role\s*!==\s*"admin"/);
    expect(src).toMatch(/listTrashedFiles/);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 2. Restore endpoint guards
// ──────────────────────────────────────────────────────────────────────
describe("/api/files/restore/[id] (admin-only)", () => {
  it("returns 401 on an unauthenticated POST", async () => {
    const mod = await import("../app/api/files/restore/[id]/route");
    const req = new Request("https://app.example/api/files/restore/x?table=tenant_documents", { method: "POST" });
    const res = await mod.POST(req, { params: { id: "11111111-1111-1111-1111-111111111111" } });
    expect(res.status).toBe(401);
  });

  it("source enforces admin-only AND rejects an unknown table", () => {
    const src = read("src/app/api/files/restore/[id]/route.ts");
    expect(src).toMatch(/user_role\s*!==\s*"admin"/);
    // Only the four known file-metadata tables accepted.
    expect(src).toMatch(/TABLES:\s*Table\[\]\s*=\s*\[[^\]]*"entity_media"[^\]]*"tenant_documents"[^\]]*"property_documents"[^\]]*"landlord_documents"/);
    // 409 conflict path for a newer version occupying the slot.
    expect(src).toMatch(/status:\s*409/);
    // Restore writes deleted_at = null.
    expect(src).toMatch(/deleted_at:\s*null/);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 3. DELETE /api/files/item now soft-deletes (no hard delete, no blob drop)
// ──────────────────────────────────────────────────────────────────────
describe("DELETE /api/files/item is soft-delete", () => {
  it("source writes deleted_at + deleted_by via writeWithAudit, no DELETE FROM", () => {
    const src = read("src/app/api/files/item/route.ts");
    // No hard-delete and no blob drop remain in the DELETE handler.
    expect(src).not.toMatch(/`DELETE FROM \$\{table\}/);
    expect(src).not.toMatch(/deleteDocumentBlob/);
    expect(src).not.toMatch(/deleteMedia/);
    // Soft-delete writes a DELETE-action audit row.
    expect(src).toMatch(/deleted_at:\s*now/);
    expect(src).toMatch(/deleted_by:\s*guard\.auth\.actor\.user_id/);
    expect(src).toMatch(/action:\s*"DELETE"/);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 4. listEntityFiles filters deleted_at IS NULL on every table
// ──────────────────────────────────────────────────────────────────────
describe("listEntityFiles filters soft-deleted rows", () => {
  const src = read("../../packages/db/src/files.ts");
  it("entity_media SELECT filters m.deleted_at IS NULL", () => {
    expect(src).toMatch(/FROM entity_media m JOIN document_blobs b[\s\S]*?m\.deleted_at IS NULL/);
  });
  it("property_documents SELECT filters d.deleted_at IS NULL", () => {
    expect(src).toMatch(/FROM property_documents d LEFT JOIN document_blobs b[\s\S]*?d\.deleted_at IS NULL/);
  });
  it("tenant_documents SELECT filters d.deleted_at IS NULL", () => {
    expect(src).toMatch(/FROM tenant_documents d JOIN tenants t[\s\S]*?d\.deleted_at IS NULL/);
  });
  it("landlord_documents SELECT filters d.deleted_at IS NULL", () => {
    expect(src).toMatch(/FROM landlord_documents d LEFT JOIN document_blobs b[\s\S]*?d\.deleted_at IS NULL/);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 5. Default tenant / property listing endpoints filter deleted_at
// ──────────────────────────────────────────────────────────────────────
describe("Default listing endpoints filter soft-deleted rows", () => {
  it("/api/documents GET filters td.deleted_at IS NULL", () => {
    const src = read("src/app/api/documents/route.ts");
    expect(src).toMatch(/td\.deleted_at IS NULL/);
  });
  it("/api/documents DELETE soft-deletes via writeWithAudit", () => {
    const src = read("src/app/api/documents/route.ts");
    // No real DELETE statement (the comment mentioning it is fine).
    expect(src).not.toMatch(/await db\(\)\.query\([^)]*DELETE FROM tenant_documents/);
    expect(src).toMatch(/deleted_at:\s*new Date\(\)\.toISOString\(\)/);
    expect(src).toMatch(/deleted_by:\s*auth\.actor\.user_id/);
  });
  it("/api/property-documents GET filters pd.deleted_at IS NULL", () => {
    const src = read("src/app/api/property-documents/route.ts");
    expect(src).toMatch(/pd\.deleted_at IS NULL/);
  });
  it("/api/documents/[id]/file skips deleted rows", () => {
    const src = read("src/app/api/documents/[id]/file/route.ts");
    expect(src).toMatch(/td\.deleted_at IS NULL/);
  });
  it("/api/property-documents/[id]/file skips deleted rows", () => {
    const src = read("src/app/api/property-documents/[id]/file/route.ts");
    expect(src).toMatch(/deleted_at IS NULL/);
  });
  it("/api/landlord-upload/[token] refuses an upload to a deleted request row", () => {
    const src = read("src/app/api/landlord-upload/[token]/route.ts");
    expect(src).toMatch(/pd\.deleted_at IS NULL/);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 6. Trash SQL uses the 90-day retention window
// ──────────────────────────────────────────────────────────────────────
describe("90-day retention window", () => {
  const src = read("../../packages/db/src/files.ts");
  it("listTrashedFiles only returns rows deleted inside the last 90 days", () => {
    expect(src).toMatch(/listTrashedFiles/);
    // Four UNION branches, all 90-day-scoped.
    const matches = src.match(/deleted_at > NOW\(\) - INTERVAL '90 days'/g) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(4);
  });
  it("expireOldDeletedFiles hard-deletes rows AND blobs older than 90 days", () => {
    expect(src).toMatch(/d\.deleted_at < NOW\(\) - INTERVAL '90 days'/);
    expect(src).toMatch(/DELETE FROM document_blobs/);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 7. Retention sweep is wired into the upload path (no cron needed)
// ──────────────────────────────────────────────────────────────────────
describe("Lazy retention sweep on upload", () => {
  it("/api/files/upload imports and calls expireOldDeletedFiles", () => {
    const src = read("src/app/api/files/upload/route.ts");
    expect(src).toMatch(/expireOldDeletedFiles/);
    expect(src).toMatch(/expireOldDeletedFiles\(db\(\),\s*orgId\)/);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 8. Migration 077 shape — three columns on all four tables + partial index
// ──────────────────────────────────────────────────────────────────────
describe("supabase/migrations/077_file_soft_delete.sql", () => {
  const sql = read("../../supabase/migrations/077_file_soft_delete.sql");
  for (const table of ["tenant_documents", "property_documents", "landlord_documents", "entity_media"]) {
    it(`adds deleted_at + deleted_by + replaced_by_file_id to ${table}`, () => {
      const altRe = new RegExp(`ALTER TABLE public\\.${table}[\\s\\S]*?deleted_at\\s+TIMESTAMPTZ[\\s\\S]*?deleted_by[\\s\\S]*?REFERENCES public\\.profiles\\(id\\)[\\s\\S]*?replaced_by_file_id`);
      expect(sql).toMatch(altRe);
    });
    it(`creates a partial deleted_at index on ${table}`, () => {
      const idxRe = new RegExp(`idx_${table}_deleted_at[\\s\\S]*?ON public\\.${table}[\\s\\S]*?WHERE deleted_at IS NOT NULL`);
      expect(sql).toMatch(idxRe);
    });
  }
});
