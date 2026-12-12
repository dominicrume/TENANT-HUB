/**
 * 165 — HB claims API + derivation tests.
 *
 * Covers the three things a quiet regression would kill:
 *  1. Auth guard: unauthenticated POST/PATCH/DELETE never reaches the DB
 *     (returns 401, not 500). Matches the shape of critical-routes.test.ts.
 *  2. Zod contracts: Create and RecordReceipt accept well-formed input and
 *     reject the common wrong-shape cases.
 *  3. Business rule: deriveHBClaimStatus — awaiting / received /
 *     short-paid / over-paid variance is the ONE place this is decided.
 *     The tenant card, the bulk report and the CSV all depend on it.
 */
import { describe, it, expect } from "vitest";
import {
  CreateHBClaimSchema,
  RecordReceiptSchema,
  UpdateHBClaimSchema,
  deriveHBClaimStatus,
} from "@tenant-hub/validation";

// ──────────────────────────────────────────────────────────────────────
// 1. Auth guards — cookie-less calls must 401, never 500.
// ──────────────────────────────────────────────────────────────────────
describe("HB claims API guards", () => {
  it("POST /api/hb-claims returns 401 unauthenticated (not 500)", async () => {
    const mod = await import("../app/api/hb-claims/route");
    const req = new Request("https://app.example/api/hb-claims", {
      method: "POST",
      body: JSON.stringify({
        tenant_id: "11111111-1111-1111-1111-111111111111",
        claim_month: "2026-11-01",
        claim_amount_pence: 48000,
      }),
      headers: { "content-type": "application/json" },
    });
    const res = await mod.POST(req);
    expect([401, 403]).toContain(res.status);
  });

  it("GET /api/hb-claims returns 401 unauthenticated", async () => {
    const mod = await import("../app/api/hb-claims/route");
    const req = new Request("https://app.example/api/hb-claims?tenant_id=x", { method: "GET" });
    const res = await mod.GET(req);
    expect([401, 403]).toContain(res.status);
  });

  it("PATCH /api/hb-claims/[id] returns 401 unauthenticated", async () => {
    const mod = await import("../app/api/hb-claims/[id]/route");
    const req = new Request("https://app.example/api/hb-claims/abc", {
      method: "PATCH",
      body: JSON.stringify({ received_amount_pence: 48000, received_at: "2026-11-30" }),
      headers: { "content-type": "application/json" },
    });
    const res = await mod.PATCH(req, { params: { id: "22222222-2222-2222-2222-222222222222" } });
    expect([401, 403]).toContain(res.status);
  });

  it("DELETE /api/hb-claims/[id] returns 401 unauthenticated", async () => {
    const mod = await import("../app/api/hb-claims/[id]/route");
    const req = new Request("https://app.example/api/hb-claims/abc", { method: "DELETE" });
    const res = await mod.DELETE(req, { params: { id: "33333333-3333-3333-3333-333333333333" } });
    expect([401, 403]).toContain(res.status);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 2. Zod contracts.
// ──────────────────────────────────────────────────────────────────────
describe("CreateHBClaimSchema", () => {
  const base = {
    tenant_id: "11111111-1111-1111-1111-111111111111",
    claim_month: "2026-11-01",
    claim_amount_pence: 48000,
  };

  it("accepts a well-formed claim", () => {
    const r = CreateHBClaimSchema.safeParse(base);
    expect(r.success).toBe(true);
  });

  it("rejects a claim_month that isn't first-of-month (DB unique would silently dupe)", () => {
    const r = CreateHBClaimSchema.safeParse({ ...base, claim_month: "2026-11-15" });
    expect(r.success).toBe(false);
  });

  it("rejects a negative claim_amount_pence", () => {
    const r = CreateHBClaimSchema.safeParse({ ...base, claim_amount_pence: -100 });
    expect(r.success).toBe(false);
  });

  it("accepts optional bcc_reference and notes", () => {
    const r = CreateHBClaimSchema.safeParse({ ...base, bcc_reference: "BCC-123", notes: "chased 5 Nov" });
    expect(r.success).toBe(true);
  });

  it("rejects a non-UUID tenant_id (prevents bogus FK writes)", () => {
    const r = CreateHBClaimSchema.safeParse({ ...base, tenant_id: "not-a-uuid" });
    expect(r.success).toBe(false);
  });
});

describe("RecordReceiptSchema", () => {
  it("accepts a well-formed receipt", () => {
    const r = RecordReceiptSchema.safeParse({ received_amount_pence: 48000, received_at: "2026-11-30" });
    expect(r.success).toBe(true);
  });

  it("rejects a non-ISO received_at", () => {
    const r = RecordReceiptSchema.safeParse({ received_amount_pence: 48000, received_at: "30/11/2026" });
    expect(r.success).toBe(false);
  });

  it("rejects a negative received_amount_pence", () => {
    const r = RecordReceiptSchema.safeParse({ received_amount_pence: -1, received_at: "2026-11-30" });
    expect(r.success).toBe(false);
  });
});

describe("UpdateHBClaimSchema", () => {
  it("rejects an empty body (no fields to update)", () => {
    const r = UpdateHBClaimSchema.safeParse({});
    expect(r.success).toBe(false);
  });

  it("accepts a single-field update (notes only)", () => {
    const r = UpdateHBClaimSchema.safeParse({ notes: "late" });
    expect(r.success).toBe(true);
  });

  it("accepts null to clear a nullable field", () => {
    const r = UpdateHBClaimSchema.safeParse({ bcc_reference: null });
    expect(r.success).toBe(true);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 3. Variance derivation — the one business rule everything agrees on.
// ──────────────────────────────────────────────────────────────────────
describe("deriveHBClaimStatus", () => {
  it("null received → awaiting", () => {
    expect(deriveHBClaimStatus({ claim_amount_pence: 48000, received_amount_pence: null }))
      .toEqual({ status: "awaiting", variance_pence: 0 });
  });

  it("exact match → received, variance 0", () => {
    expect(deriveHBClaimStatus({ claim_amount_pence: 48000, received_amount_pence: 48000 }))
      .toEqual({ status: "received", variance_pence: 0 });
  });

  it("underpayment → short, variance negative", () => {
    expect(deriveHBClaimStatus({ claim_amount_pence: 48000, received_amount_pence: 42000 }))
      .toEqual({ status: "short", variance_pence: -6000 });
  });

  it("overpayment → over, variance positive", () => {
    expect(deriveHBClaimStatus({ claim_amount_pence: 48000, received_amount_pence: 50000 }))
      .toEqual({ status: "over", variance_pence: 2000 });
  });

  it("zero-received counts as short, not awaiting (BCC refused the claim)", () => {
    expect(deriveHBClaimStatus({ claim_amount_pence: 48000, received_amount_pence: 0 }))
      .toEqual({ status: "short", variance_pence: -48000 });
  });
});
