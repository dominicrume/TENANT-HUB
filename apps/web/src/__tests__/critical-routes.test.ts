/**
 * 132 — Six critical route/guard tests. Priority bumped after commit 144,
 * where a UUID-vs-text column mismatch returned HTTP 500 on every tenant
 * page cadence check for days with no test to catch it. These assertions
 * cover the six places where a silent regression would hurt the most:
 *
 *  1. Stripe webhook       — refuses when secret missing; refuses missing signature
 *  2. Subscription webhook — same handler, assert the subscription branch exists
 *  3. Tenant PATCH         — rejects unauthenticated 401 (not 500)
 *  4. Intake commit        — rejects unauthenticated 401, then validates body
 *  5. Landlord scope       — pure-function correctness in every mode
 *  6. Platform-owner guard — env-driven, empty list refuses all
 *
 * We intentionally don't exercise the pg data path here (that would need a
 * live Postgres); the goal is contract shape + guard behavior, which is
 * what commit 144 proved we were missing. A handler that explodes before
 * its auth check still fails this suite.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { landlordScope } from "../lib/landlord-scope";
import { isPlatformOwner, platformOwnerEmails, isPublicSignupAllowed } from "../lib/user-admin";

// ──────────────────────────────────────────────────────────────────────
// 1 + 2. Stripe + subscription webhook
// ──────────────────────────────────────────────────────────────────────
describe("Stripe webhook guards", () => {
  const originalEnv = { ...process.env };
  afterEach(() => { process.env = { ...originalEnv }; });

  it("returns 503 when STRIPE_WEBHOOK_SECRET is not set", async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    const mod = await import("../app/api/webhooks/stripe/route");
    const req = new Request("https://app.example/api/webhooks/stripe", { method: "POST", body: "{}", headers: { "stripe-signature": "x" } });
    const res = await mod.POST(req);
    expect(res.status).toBe(503);
  });

  it("returns 400 when stripe-signature header missing (secret set)", async () => {
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
    const mod = await import("../app/api/webhooks/stripe/route");
    const req = new Request("https://app.example/api/webhooks/stripe", { method: "POST", body: "{}" });
    const res = await mod.POST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/signature/i);
  });

  it("returns 400 when stripe-signature is bogus (secret set)", async () => {
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
    const mod = await import("../app/api/webhooks/stripe/route");
    const req = new Request("https://app.example/api/webhooks/stripe", {
      method: "POST",
      body: JSON.stringify({ type: "customer.subscription.deleted" }),
      headers: { "stripe-signature": "t=0,v1=deadbeef", "content-type": "application/json" },
    });
    const res = await mod.POST(req);
    expect(res.status).toBe(400);
  });

  it("subscription-deleted branch is wired into the switch", async () => {
    // Shape check — the route file names the two subscription-class events
    // so a casual refactor that drops one of them fails the test.
    const src = await import("fs").then((f) => f.readFileSync("src/app/api/webhooks/stripe/route.ts", "utf8"));
    expect(src).toMatch(/customer\.subscription\.deleted/);
    expect(src).toMatch(/invoice\.payment_failed/);
    expect(src).toMatch(/checkout\.session\.completed/);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 3. Tenant PATCH guard (cookie-less call)
// ──────────────────────────────────────────────────────────────────────
describe("Tenant PATCH guard", () => {
  it("returns 401 on unauthenticated PATCH (not 500)", async () => {
    // getApiAuth reads the session cookie via next/headers; a Request without
    // one resolves to null and the route returns 401. If the handler ever
    // throws before the auth check, this test fails loudly.
    const mod = await import("../app/api/tenants/[id]/route");
    const req = new Request("https://app.example/api/tenants/abc", { method: "PATCH", body: "{}" });
    const res = await mod.PATCH(req, { params: { id: "11111111-1111-1111-1111-111111111111" } });
    expect([401, 403]).toContain(res.status);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 4. Intake commit guard
// ──────────────────────────────────────────────────────────────────────
describe("Intake commit guard", () => {
  it("returns 401 on unauthenticated POST", async () => {
    const mod = await import("../app/api/intake/commit/route");
    const req = new Request("https://app.example/api/intake/commit", { method: "POST", body: JSON.stringify({ draftId: "x" }) });
    const res = await mod.POST(req);
    expect(res.status).toBe(401);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 5. Landlord-scope pure-function correctness
// ──────────────────────────────────────────────────────────────────────
describe("landlordScope", () => {
  const LAND = "22222222-2222-2222-2222-222222222222";

  it("returns empty sql + params when landlord is null (all-landlords mode)", () => {
    const auth = { actor: { landlord_id: null } as any };
    const r = landlordScope(auth, "direct", { paramIndex: 2 });
    expect(r.sql).toBe("");
    expect(r.params).toEqual([]);
  });

  it("direct mode emits a simple AND col = $n", () => {
    const auth = { actor: { landlord_id: LAND } as any };
    const r = landlordScope(auth, "direct", { paramIndex: 3 });
    expect(r.sql).toMatch(/AND landlord_id = \$3/);
    expect(r.params).toEqual([LAND]);
  });

  it("viaProperty mode subquery filters property_id to landlord's properties", () => {
    const auth = { actor: { landlord_id: LAND } as any };
    const r = landlordScope(auth, "viaProperty", { paramIndex: 2 });
    expect(r.sql).toMatch(/property_id IN \(SELECT id FROM properties WHERE landlord_id = \$2\)/);
  });

  it("tenantsTable with includeUnhoused keeps unhoused tenants reachable", () => {
    const auth = { actor: { landlord_id: LAND } as any };
    const r = landlordScope(auth, "tenantsTable", { paramIndex: 2, includeUnhoused: true });
    expect(r.sql).toMatch(/NOT IN \(SELECT tenant_id FROM tenancies WHERE status = 'active'\)/);
  });

  it("tenantsTable without includeUnhoused does NOT emit the unhoused OR branch", () => {
    const auth = { actor: { landlord_id: LAND } as any };
    const r = landlordScope(auth, "tenantsTable", { paramIndex: 2 });
    expect(r.sql).not.toMatch(/NOT IN \(SELECT tenant_id FROM tenancies/);
  });
});

// ──────────────────────────────────────────────────────────────────────
// 6. Platform-owner guard (env-driven; empty list refuses all)
// ──────────────────────────────────────────────────────────────────────
describe("Platform-owner guard", () => {
  const originalEnv = { ...process.env };
  beforeEach(() => { process.env = { ...originalEnv }; });
  afterEach(() => { process.env = { ...originalEnv }; });

  it("empty PLATFORM_OWNER_EMAILS → nobody is a platform owner", () => {
    delete process.env.PLATFORM_OWNER_EMAILS;
    expect(platformOwnerEmails()).toEqual([]);
    expect(isPlatformOwner({ email: "anyone@example.com" })).toBe(false);
  });

  it("PLATFORM_OWNER_EMAILS matches case-insensitively", () => {
    process.env.PLATFORM_OWNER_EMAILS = "RuMe@Example.COM, other@x.com";
    expect(isPlatformOwner({ email: "rume@example.com" })).toBe(true);
    expect(isPlatformOwner({ email: "stranger@x.com" })).toBe(false);
  });

  it("isPublicSignupAllowed is TRUE on a fresh platform (no owner yet, no override)", () => {
    delete process.env.PLATFORM_OWNER_EMAILS;
    delete process.env.PLATFORM_SIGNUP_MODE;
    expect(isPublicSignupAllowed()).toBe(true);
  });

  it("isPublicSignupAllowed is FALSE once an owner exists (prod closed-signup)", () => {
    process.env.PLATFORM_OWNER_EMAILS = "owner@x.com";
    delete process.env.PLATFORM_SIGNUP_MODE;
    expect(isPublicSignupAllowed()).toBe(false);
  });

  it("isPublicSignupAllowed respects PLATFORM_SIGNUP_MODE=open override", () => {
    process.env.PLATFORM_OWNER_EMAILS = "owner@x.com";
    process.env.PLATFORM_SIGNUP_MODE = "open";
    expect(isPublicSignupAllowed()).toBe(true);
  });
});
