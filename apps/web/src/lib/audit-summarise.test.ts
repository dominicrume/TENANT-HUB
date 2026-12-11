/**
 * 159 — unit tests for summariseRows. Covers day grouping, the richest
 * sentence (tenancies CREATE with name + room + property), consent typing,
 * tenant field detection, and the generic fallback for an uncosted table.
 */
import { describe, it, expect } from "vitest";
import { summariseRows, type AuditRow, type DayGroup } from "./audit-summarise";

const TODAY = new Date("2026-12-11T12:00:00Z");

function row(partial: Partial<AuditRow>): AuditRow {
  return {
    id: partial.id ?? Math.random().toString(36).slice(2),
    created_at: partial.created_at ?? "2026-12-11T10:00:00Z",
    action: partial.action ?? "CREATE",
    table_name: partial.table_name ?? "tenants",
    user_name: partial.user_name ?? "muhammad rehman",
    tenant_id: partial.tenant_id ?? null,
    blockchain_hash: partial.blockchain_hash ?? "deadbeef",
    record_snapshot: partial.record_snapshot ?? null,
  };
}

function first(days: DayGroup[]): DayGroup {
  const d = days[0];
  if (!d) throw new Error("expected at least one day group");
  return d;
}

describe("summariseRows", () => {
  it("groups rows by day and labels today / yesterday / weekday", () => {
    const rows = [
      row({ created_at: "2026-12-11T09:00:00Z", table_name: "tenants", action: "CREATE" }),
      row({ created_at: "2026-12-10T22:00:00Z", table_name: "tenant_documents" }),
      row({ created_at: "2026-12-10T08:00:00Z", table_name: "tenant_documents" }),
      row({ created_at: "2026-12-08T10:00:00Z", table_name: "tenants", action: "UPDATE" }),
    ];
    const days = summariseRows(rows, TODAY);
    expect(days).toHaveLength(3);
    const [d0, d1, d2] = days;
    expect(d0?.dateKey).toBe("2026-12-11");
    expect(d0?.label).toBe("Today — 11 Dec");
    expect(d1?.label).toBe("Yesterday — 10 Dec");
    expect(d2?.label).toMatch(/Dec/);
    expect(d2?.label).toMatch(/08/);
    expect(d2?.label).not.toMatch(/Today|Yesterday/);
    expect(d1?.rows).toHaveLength(2);
  });

  it("writes a rich placement sentence for tenancies CREATE when name/room/property are in the snapshot", () => {
    const day = first(summariseRows([row({
      table_name: "tenancies",
      action: "CREATE",
      record_snapshot: { tenant_name: "shofiqul haque", room_ref: "2", property_address: "72 Hob Moor Rd" },
    })], TODAY));
    expect(day.sentences).toContain("1 tenant placed (shofiqul haque → Room 2, 72 Hob Moor Rd)");
  });

  it("counts consents and lists distinct consent types", () => {
    const day = first(summariseRows([
      row({ table_name: "tenant_consents", action: "SIGN", record_snapshot: { consent_type: "data_protection" } }),
      row({ table_name: "tenant_consents", action: "SIGN", record_snapshot: { consent_type: "service_charge" } }),
    ], TODAY));
    expect(day.sentences.some((s) => /2 consents signed \(.*data_protection.*service_charge.*\)/.test(s))).toBe(true);
  });

  it("surfaces notable tenant UPDATE fields (referral_source, room_number)", () => {
    const day = first(summariseRows([
      row({ table_name: "tenants", action: "UPDATE", record_snapshot: { referral_source: "self_referred" } }),
      row({ table_name: "tenants", action: "UPDATE", record_snapshot: { room_number: "5" } }),
    ], TODAY));
    expect(day.sentences[0]).toMatch(/2 tenant records edited \(incl\. .*referral source.*room number.*\)/);
  });

  it("falls back to a generic sentence for an uncosted table", () => {
    const day = first(summariseRows([row({ table_name: "widgets_and_sprockets", action: "CREATE" })], TODAY));
    expect(day.sentences).toEqual(["1 widgets and sprockets record changed"]);
  });
});
