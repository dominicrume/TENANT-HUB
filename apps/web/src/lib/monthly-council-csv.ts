export interface ReportRow {
  tenant_id: string;
  tenant_name: string;
  dob: string | null;
  nino: string | null;
  property_id: string | null;
  property_name: string | null;
  unit_id: string | null;
  room_reference: string | null;
  hb_claimed_pence: number;
  hb_received_pence: number;
  variance_pence: number;
  support_minutes: number;
  support_hours: number;
  voids_days: number;
}

export interface PropertyVoid {
  property_id: string;
  property_name: string;
  total_days: number;
  void_days: number;
  occupied_days: number;
}

export interface ReportPayload {
  month: string;
  month_label: string;
  landlord_id: string | null;
  landlord_name: string | null;
  rows: ReportRow[];
  property_voids: PropertyVoid[];
  totals: {
    hb_claimed_pence: number;
    hb_received_pence: number;
    variance_pence: number;
    support_hours: number;
    voids_days: number;
  };
}

export function penceToPoundStr(p: number | null | undefined): string {
  if (p === null || p === undefined) return "";
  return (Number(p) / 100).toFixed(2);
}

export function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCsv(payload: ReportPayload): string {
  const headers = [
    "Tenant",
    "DOB",
    "NINO",
    "Property",
    "Room",
    "HB claimed (£)",
    "HB received (£)",
    "Variance (£)",
    "Support hours",
    "Voids (days)",
  ];
  const lines = [headers.map(csvEscape).join(",")];
  for (const r of payload.rows) {
    lines.push(
      [
        r.tenant_name,
        r.dob ?? "",
        r.nino ?? "",
        r.property_name ?? "",
        r.room_reference ?? "",
        penceToPoundStr(r.hb_claimed_pence),
        penceToPoundStr(r.hb_received_pence),
        penceToPoundStr(r.variance_pence),
        r.support_hours.toFixed(2),
        String(r.voids_days),
      ].map(csvEscape).join(","),
    );
  }
  lines.push(
    [
      "TOTAL",
      "",
      "",
      "",
      "",
      penceToPoundStr(payload.totals.hb_claimed_pence),
      penceToPoundStr(payload.totals.hb_received_pence),
      penceToPoundStr(payload.totals.variance_pence),
      payload.totals.support_hours.toFixed(2),
      String(payload.totals.voids_days),
    ].map(csvEscape).join(","),
  );
  return lines.join("\r\n") + "\r\n";
}
