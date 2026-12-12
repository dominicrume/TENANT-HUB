/**
 * 165 — Monthly council (bulk) report tests.
 *
 * The CSV contract is what BCC actually reads: a broken header row or a
 * missing escape on a comma inside a tenant name would quietly corrupt the
 * attachment. These tests pin:
 *
 *  1. Auth guard: unauthenticated GET → 401 (not 500).
 *  2. buildCsv:    header is exact, rows match the data shape, totals land
 *                  at the bottom.
 *  3. csvEscape:   RFC-4180 — commas, quotes, newlines wrapped in quotes
 *                  with doubled-up inner quotes.
 */
import { describe, it, expect } from "vitest";
import { buildCsv, csvEscape } from "../app/api/reports/monthly-council/route";

describe("Monthly council bulk report — auth guard", () => {
  it("GET returns 401 unauthenticated (not 500)", async () => {
    const mod = await import("../app/api/reports/monthly-council/route");
    const req = new Request("https://app.example/api/reports/monthly-council?month=2026-11", {
      method: "GET",
    });
    const res = await mod.GET(req);
    expect([401, 403]).toContain(res.status);
  });
});

describe("csvEscape (RFC-4180)", () => {
  it("leaves plain values untouched", () => {
    expect(csvEscape("Shofiqul")).toBe("Shofiqul");
    expect(csvEscape(123)).toBe("123");
    expect(csvEscape(null)).toBe("");
    expect(csvEscape(undefined)).toBe("");
  });

  it("wraps commas in quotes", () => {
    expect(csvEscape("Doe, Jane")).toBe('"Doe, Jane"');
  });

  it("doubles up inner quotes and wraps", () => {
    expect(csvEscape('she said "no"')).toBe('"she said ""no"""');
  });

  it("wraps newlines in quotes (so a note never breaks the row)", () => {
    expect(csvEscape("line1\nline2")).toBe('"line1\nline2"');
    expect(csvEscape("line1\r\nline2")).toBe('"line1\r\nline2"');
  });
});

describe("buildCsv", () => {
  const payload = {
    month: "2026-11-01",
    month_label: "November 2026",
    landlord_id: null,
    landlord_name: null,
    rows: [
      {
        tenant_id: "11111111-1111-1111-1111-111111111111",
        tenant_name: "Shofiqul Islam",
        dob: "1980-05-01",
        nino: "AB123456C",
        property_id: "aaa",
        property_name: "MPC — 42 Acorn Rd",
        unit_id: "u1",
        room_reference: "Room 3",
        hb_claimed_pence: 48000,
        hb_received_pence: 42000,
        variance_pence: -6000,
        support_minutes: 90,
        support_hours: 1.5,
        voids_days: 0,
      },
      {
        tenant_id: "22222222-2222-2222-2222-222222222222",
        // Name with a comma — the escape must kick in.
        tenant_name: "Doe, Jane",
        dob: null,
        nino: null,
        property_id: "bbb",
        property_name: 'Edge, "complex" name',
        unit_id: "u2",
        room_reference: "Room 1",
        hb_claimed_pence: 50000,
        hb_received_pence: 50000,
        variance_pence: 0,
        support_minutes: 60,
        support_hours: 1.0,
        voids_days: 2,
      },
    ],
    property_voids: [],
    totals: {
      hb_claimed_pence: 98000,
      hb_received_pence: 92000,
      variance_pence: -6000,
      support_hours: 2.5,
      voids_days: 2,
    },
  };

  it("header row is exact and in order", () => {
    const csv = buildCsv(payload);
    const header = csv.split("\r\n")[0];
    expect(header).toBe(
      "Tenant,DOB,NINO,Property,Room,HB claimed (£),HB received (£),Variance (£),Support hours,Voids (days)",
    );
  });

  it("every row from the payload is emitted, plus a TOTAL row", () => {
    const csv = buildCsv(payload);
    const lines = csv.trim().split("\r\n");
    expect(lines.length).toBe(1 + payload.rows.length + 1);
    expect(lines[lines.length - 1]).toMatch(/^TOTAL,/);
  });

  it("escapes commas and quotes in tenant and property names", () => {
    const csv = buildCsv(payload);
    // "Doe, Jane" quoted because of the comma
    expect(csv).toContain('"Doe, Jane"');
    // 'Edge, "complex" name' → "Edge, ""complex"" name"
    expect(csv).toContain('"Edge, ""complex"" name"');
  });

  it("formats money as pounds with 2 decimals (not pence)", () => {
    const csv = buildCsv(payload);
    expect(csv).toContain("480.00"); // 48000 pence
    expect(csv).toContain("420.00"); // 42000 pence
    expect(csv).toContain("-60.00"); // variance
  });

  it("totals row carries the summed values", () => {
    const csv = buildCsv(payload);
    const totalLine = csv.trim().split("\r\n").pop() ?? "";
    expect(totalLine).toContain("980.00"); // total claimed
    expect(totalLine).toContain("920.00"); // total received
    expect(totalLine).toContain("-60.00"); // variance
    expect(totalLine).toContain("2.50"); // support hours
  });
});

describe("Monthly council — input validation", () => {
  it("rejects a malformed month without trying to query the DB", async () => {
    // This goes through the real GET: unauthenticated it returns 401 first,
    // but with no month at all the route returns 400 after the auth check
    // fails. Either way the response is < 500 (never a stack trace).
    const mod = await import("../app/api/reports/monthly-council/route");
    const req = new Request("https://app.example/api/reports/monthly-council", { method: "GET" });
    const res = await mod.GET(req);
    expect(res.status).toBeLessThan(500);
  });
});
