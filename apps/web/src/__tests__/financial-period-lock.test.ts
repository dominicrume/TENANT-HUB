/**
 * 164 — Financial period lock. Guards the /api/financials/close-month
 * route at the three contracts an auditor will exercise:
 *
 *   1. A fresh close returns 201 and the resulting lock row.
 *   2. A second close for the same month is idempotent: 200 + { alreadyLocked: true }.
 *   3. A non-admin role is refused with 403, even when authenticated.
 *
 * We stub the two external dependencies this route touches — getApiAuth
 * (actor identity) and the pg driver underneath packages/db — so the
 * test exercises the handler's own branches without needing a live
 * database. The second CloseMonthRequest also exercises the Zod schema:
 * a non-first-of-month date parses as a validation error.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const adminActor = {
  user_id: "11111111-1111-1111-1111-111111111111",
  user_name: "A. Admin",
  user_role: "admin" as const,
  brand: "ma",
  org_id: "22222222-2222-2222-2222-222222222222",
  landlord_id: null,
  landlord_name: null,
};
const supportActor = { ...adminActor, user_role: "support_worker" as const, user_id: "33333333-3333-3333-3333-333333333333" };

/** The pg driver stub — a queue of "when a query that matches starts with ...,
 *  return these rows" entries. Lets each test wire the exact round-trip it needs. */
const queries: Array<{ test: RegExp; rows: unknown[] }> = [];
function pushQuery(test: RegExp, rows: unknown[]) { queries.push({ test, rows }); }

vi.mock("../lib/api-auth", () => ({
  getApiAuth: vi.fn(async () => ({ actor: adminActor })),
}));

vi.mock("@tenant-hub/db", () => ({
  db: () => ({
    query: vi.fn(async (sql: string) => {
      const match = queries.find((q) => q.test.test(sql));
      if (!match) return { rows: [] };
      return { rows: match.rows };
    }),
  }),
  writeWithAudit: vi.fn(async ({ record }: { record: Record<string, unknown> }) => ({
    data: {
      id: "44444444-4444-4444-4444-444444444444",
      org_id: record.org_id,
      period_month: record.period_month,
      locked_at: "2026-12-12T10:00:00.000Z",
      locked_by: record.locked_by,
      note: record.note ?? null,
    },
    audit_hash: "deadbeef",
  })),
}));

import * as apiAuth from "../lib/api-auth";

async function freshRoute() {
  // Each test needs the module's bindings re-initialised so the mocked
  // getApiAuth reads the latest impl from the test.
  vi.resetModules();
  return await import("../app/api/financials/close-month/route");
}

describe("POST /api/financials/close-month", () => {
  beforeEach(() => {
    queries.length = 0;
    (apiAuth.getApiAuth as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ actor: adminActor });
  });

  it("closes a month: returns 201 and the created lock row", async () => {
    // No existing lock → the SELECT returns no rows; writeWithAudit then runs.
    pushQuery(/FROM financial_period_locks\s+WHERE org_id/, []);
    const mod = await freshRoute();
    const req = new Request("https://app.example/api/financials/close-month", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ period_month: "2026-11-01", note: "Closed by A. Admin after reconciling." }),
    });
    const res = await mod.POST(req);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.alreadyLocked).toBe(false);
    expect(body.lock).toBeDefined();
    expect(body.lock.period_month).toBe("2026-11-01");
    expect(body.lock.org_id).toBe(adminActor.org_id);
  });

  it("is idempotent: a second close for the same month returns 200 + alreadyLocked", async () => {
    // The pre-write SELECT already finds the lock, so writeWithAudit is never called.
    pushQuery(/FROM financial_period_locks\s+WHERE org_id/, [{
      id: "55555555-5555-5555-5555-555555555555",
      org_id: adminActor.org_id,
      period_month: "2026-11-01",
      locked_at: "2026-11-30T17:04:00.000Z",
      locked_by: adminActor.user_id,
      note: "Closed by A. Admin.",
    }]);
    const mod = await freshRoute();
    const req = new Request("https://app.example/api/financials/close-month", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ period_month: "2026-11-01" }),
    });
    const res = await mod.POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.alreadyLocked).toBe(true);
    expect(body.lockedAt).toBe("2026-11-30T17:04:00.000Z");
    expect(body.lock.period_month).toBe("2026-11-01");
  });

  it("refuses a non-admin role with 403, even when authenticated", async () => {
    (apiAuth.getApiAuth as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ actor: supportActor });
    const mod = await freshRoute();
    const req = new Request("https://app.example/api/financials/close-month", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ period_month: "2026-11-01" }),
    });
    const res = await mod.POST(req);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toMatch(/admin/i);
  });

  it("rejects a non-first-of-month date as a 422 validation error", async () => {
    const mod = await freshRoute();
    const req = new Request("https://app.example/api/financials/close-month", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ period_month: "2026-11-15" }),
    });
    const res = await mod.POST(req);
    expect(res.status).toBe(422);
  });
});
