import { NextResponse } from "next/server";
import { db, writeWithAudit } from "@tenant-hub/db";
import { withRouteHandler } from "../../../lib/api-handler";
import { toSafeErrorMessage } from "../../../lib/safe-error";
import { DIARY_KINDS, RECURRENCES, occurrences, type DiaryItem, type Recurrence, type Feedback } from "../../../lib/diary";
import { landlordScope, isPropertyInScope } from "../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

const KINDS = new Set<string>(DIARY_KINDS.map((k) => k.key));
const STATUSES = new Set(["confirmed", "unconfirmed", "cancelled"]);
const RECUR = new Set<string>(RECURRENCES.map((r) => r.key));
const ACCOMP = new Set(["agent", "landlord", "both"]);


/**
 * GET /api/diary?from&to&who&q — the diary, read from everywhere a date
 * lives (Matloob, 2026-10-14; Rume, 2026-10-15 "a senior diary planner"):
 * hand-made events (with status), booked viewings, support sessions,
 * promises, open repairs (with assignee), certificates running out,
 * move-ins, and RENT DUE (unpaid service charges, with the amount — the
 * pink chips). `who` narrows to one person's day; `q` searches titles.
 */
export const GET = withRouteHandler({ resource: "tenants", action: "read" }, async (req, _ctx, auth) => {
  if (!auth.actor.org_id) return NextResponse.json({ items: [], people: [] });
  const url = new URL(req.url);
  const from = url.searchParams.get("from") ?? new Date().toISOString().slice(0, 10);
  const to = url.searchParams.get("to") ?? new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const who = url.searchParams.get("who");
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const org = auth.actor.org_id;
  // Landlord-scope. Each query gets whichever flavour of scope its table carries:
  //   diary_entries, certificates, maintenance_tickets — property_id → properties.landlord_id
  //   sessions, commitments, service_charges, tenants (move-ins), rent — tenant_id → tenancies → ...
  //   tenancies (projected rent) — direct via units → properties.landlord_id
  const scopeDiaryProp = landlordScope(auth, "viaProperty", { col: "d.property_id", paramIndex: 4 });
  const scopeSess = landlordScope(auth, "viaTenant", { col: "s.tenant_id", paramIndex: 4 });
  const scopeCommit = landlordScope(auth, "viaTenant", { col: "c.tenant_id", paramIndex: 4 });
  const scopeRepairs = landlordScope(auth, "viaTenant", { col: "m.tenant_id", paramIndex: 4 });
  const scopeCerts = landlordScope(auth, "viaProperty", { col: "c.property_id", paramIndex: 4 });
  const scopeMoveIns = landlordScope(auth, "tenantsTable", { col: "id", paramIndex: 4, includeUnhoused: true });
  const scopeRent = landlordScope(auth, "viaTenant", { col: "sc.tenant_id", paramIndex: 4 });
  const scopeTenancies = landlordScope(auth, "viaUnit", { col: "ty.unit_id", paramIndex: 2 });
  try {
    const [entries, sessions, commitments, repairs, certs, moveIns, rent, tenancies] = await Promise.all([
      db().query<{ id: string; kind: string; title: string; starts_at: string; ends_at: string | null; done_at: string | null; status: string; notes: string | null; tenant_id: string | null; property_id: string | null; lead_id: string | null; created_by: string; assigned_to: string | null; tenant: string | null; property: string | null; recurrence: Recurrence; recur_until: string | null; accompanied_by: "agent" | "landlord" | "both" | null; feedback: Feedback }>(
        // One-off events in the window, plus every repeating series that started before the window ends and hasn't run out.
        // Diary rows without a property can't be landlord-scoped (nothing to join on). While a landlord is active we drop
        // them: a Tenant Hub-level reminder with no property doesn't belong in a landlord-filtered view.
        `SELECT d.*, t.full_name AS tenant, p.name AS property FROM diary_entries d LEFT JOIN tenants t ON t.id = d.tenant_id LEFT JOIN properties p ON p.id = d.property_id
         WHERE d.org_id = $1 AND (
           (d.starts_at >= $2::date AND d.starts_at < ($3::date + 1))
           OR (d.recurrence <> 'none' AND d.starts_at < ($3::date + 1) AND (d.recur_until IS NULL OR d.recur_until >= $2::date))
         )${scopeDiaryProp.sql} ORDER BY d.starts_at`, [org, from, to, ...scopeDiaryProp.params]),
      db().query<{ id: string; session_date: string; tenant_id: string; full_name: string; session_type: string | null; entered_by_name: string | null }>(
        `SELECT s.id, s.session_date, s.tenant_id, t.full_name, s.session_type, s.entered_by_name FROM sessions s JOIN tenants t ON t.id = s.tenant_id
         WHERE t.org_id = $1 AND s.session_date BETWEEN $2::date AND $3::date${scopeSess.sql}`, [org, from, to, ...scopeSess.params]).catch(() => ({ rows: [] })),
      db().query<{ id: string; text: string; due_on: string; status: string; tenant_id: string | null; full_name: string | null; owner: string }>(
        `SELECT c.id, c.text, c.due_on, c.status, c.tenant_id, t.full_name, c.owner FROM commitments c LEFT JOIN tenants t ON t.id = c.tenant_id
         WHERE c.org_id = $1 AND c.due_on BETWEEN $2::date AND $3::date${scopeCommit.sql}`, [org, from, to, ...scopeCommit.params]).catch(() => ({ rows: [] })),
      db().query<{ id: string; issue_type: string; room_number: string | null; status: string; created_at: string; tenant_id: string | null; assignee: string | null }>(
        `SELECT m.id, m.issue_type, m.room_number, m.status, m.created_at, m.tenant_id, pr.full_name AS assignee FROM maintenance_tickets m LEFT JOIN profiles pr ON pr.id = m.assigned_to
         WHERE m.org_id = $1 AND m.status NOT IN ('resolved','closed') AND m.created_at::date BETWEEN $2::date AND $3::date${scopeRepairs.sql}`, [org, from, to, ...scopeRepairs.params]).catch(() => ({ rows: [] })),
      db().query<{ id: string; expires_on: string; name: string; property_id: string; property: string }>(
        `SELECT c.id, c.expires_on, ct.name, c.property_id, p.name AS property FROM certificates c JOIN certificate_types ct ON ct.id = c.certificate_type_id JOIN properties p ON p.id = c.property_id
         WHERE c.org_id = $1 AND c.expires_on BETWEEN $2::date AND ($3::date + 30)${scopeCerts.sql}`, [org, from, to, ...scopeCerts.params]).catch(() => ({ rows: [] })),
      db().query<{ id: string; full_name: string; moved_in: string; room_number: string | null }>(
        `SELECT id, full_name, moved_in, room_number FROM tenants WHERE org_id = $1 AND is_archived = false AND moved_in BETWEEN $2::date AND $3::date${scopeMoveIns.sql}`, [org, from, to, ...scopeMoveIns.params]).catch(() => ({ rows: [] })),
      db().query<{ id: string; amount: string; due_date: string | Date; is_paid: boolean; tenant_id: string; full_name: string; room_number: string | null }>(
        `SELECT sc.id, sc.amount, sc.due_date, sc.is_paid, sc.tenant_id, t.full_name, t.room_number FROM service_charges sc JOIN tenants t ON t.id = sc.tenant_id
         WHERE t.org_id = $1 AND t.is_archived = false AND sc.due_date BETWEEN $2::date AND $3::date${scopeRent.sql} ORDER BY sc.due_date`, [org, from, to, ...scopeRent.params]).catch(() => ({ rows: [] })),
      // Every active tenancy with a rent: its due days are projected into the diary even before a charge row exists
      // (Apex27 shows "£X rent due from Y" for every tenant every week — so do we).
      db().query<{ id: string; tenant_id: string; full_name: string; room_number: string | null; rent_amount: string; rent_frequency: string; start_date: string | Date | null }>(
        `SELECT ty.id, ty.tenant_id, t.full_name, t.room_number, ty.rent_amount, ty.rent_frequency::text, ty.start_date FROM tenancies ty JOIN tenants t ON t.id = ty.tenant_id
         WHERE ty.org_id = $1 AND ty.status = 'active' AND ty.rent_amount > 0 AND t.is_archived = false${scopeTenancies.sql}`, [org, ...scopeTenancies.params]).catch(() => ({ rows: [] })),
    ]);

    const today0 = new Date(new Date().toDateString());
    // Projected rent: step from the tenancy's start (or the Monday before the window) by its frequency; a real charge row on the same day wins.
    const charged = new Set(rent.rows.map((r) => `${r.tenant_id}:${String(r.due_date instanceof Date ? r.due_date.toISOString() : r.due_date).slice(0, 10)}`));
    const projectedRent: Array<Omit<DiaryItem, "day">> = [];
    for (const ty of tenancies.rows) {
      const stepDays = ty.rent_frequency === "fortnightly" ? 14 : ty.rent_frequency === "four_weekly" ? 28 : ty.rent_frequency === "weekly" ? 7 : 0;
      const fromD = new Date(`${from}T00:00:00`); const toD = new Date(`${to}T00:00:00`);
      let d = ty.start_date ? new Date(ty.start_date instanceof Date ? ty.start_date : `${String(ty.start_date).slice(0, 10)}T00:00:00`) : new Date(fromD);
      if (Number.isNaN(d.getTime())) d = new Date(fromD);
      if (!ty.start_date) d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // the Monday
      let guard = 0;
      while (d <= toD && guard++ < 400) {
        if (d >= fromD) {
          const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          if (!charged.has(`${ty.tenant_id}:${day}`)) projectedRent.push({ id: `rent:${ty.id}:${day}`, source: "rent_due", kind: "rent_due", title: `£${Number(ty.rent_amount).toFixed(2)} rent due from ${ty.full_name}`, at: day, endAt: null, allDay: true, done: false, status: "unconfirmed", href: `/tenants/${ty.tenant_id}?tab=ledger`, who: ty.full_name, where: ty.room_number, notes: `${ty.rent_frequency.replace("_", " ")} rent from the tenancy — record the payment on the ledger`, assignedTo: null, amount: Number(ty.rent_amount), recurrence: "none", accompaniedBy: null, feedback: "none", occurrence: false });
        }
        if (stepDays) d.setDate(d.getDate() + stepDays); else if (ty.rent_frequency === "quarterly") d.setMonth(d.getMonth() + 3); else d.setMonth(d.getMonth() + 1);
      }
    }
    // The day an event belongs to is its UK calendar day, not the UTC date of its timestamp —
    // a 00:30 viewing in British Summer Time was landing on the day before.
    // pg hands DATE columns back as strings but TIMESTAMPTZ (and some DATEs) as Date objects — never
    // assume a string (2026-10-15: `.slice` on a Date took the whole diary down the day October move-ins appeared).
    const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? "" : String(v));
    const dayKey = (at: unknown, allDay: boolean) => {
      if (typeof at === "string" && allDay && /^\d{4}-\d{2}-\d{2}/.test(at)) return at.slice(0, 10);
      const d = at instanceof Date ? at : new Date(String(at));
      return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
    };
    const raw: Array<Omit<DiaryItem, "day">> = [
      ...entries.rows.flatMap((d) => {
        const base = { source: (d.kind === "viewing" && (d.lead_id || d.tenant_id) ? "viewing" : "diary") as DiaryItem["source"], kind: d.kind, title: d.title, allDay: false, status: (d.status || "confirmed") as DiaryItem["status"], href: d.lead_id ? "/leads" : d.tenant_id ? `/tenants/${d.tenant_id}` : d.property_id ? `/properties/${d.property_id}` : null, who: d.tenant, where: d.property, notes: d.notes, assignedTo: d.assigned_to, amount: null, recurrence: d.recurrence ?? "none", accompaniedBy: d.accompanied_by ?? null, feedback: d.feedback ?? "none" };
        if (!d.recurrence || d.recurrence === "none") return [{ ...base, id: d.id, at: d.starts_at, endAt: d.ends_at, done: Boolean(d.done_at), occurrence: false }];
        // A repeating series: one row per day it lands on in the window. Its length carries over; "done" belongs to the first date only.
        const len = d.ends_at ? new Date(d.ends_at).getTime() - new Date(d.starts_at).getTime() : 0;
        const firstDay = new Date(d.starts_at).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
        return occurrences(d.starts_at, d.recurrence, d.recur_until, from, to).map((at) => {
          const day = at.toLocaleDateString("en-CA", { timeZone: "Europe/London" });
          return { ...base, id: day === firstDay ? d.id : `${d.id}@${day}`, at: at.toISOString(), endAt: len ? new Date(at.getTime() + len).toISOString() : null, done: day === firstDay ? Boolean(d.done_at) : false, occurrence: day !== firstDay };
        });
      }),
      ...sessions.rows.map((s) => ({ id: s.id, source: "session" as const, kind: "session", title: `Support session · ${s.full_name}${s.session_type ? ` · ${s.session_type}` : ""}`, at: s.session_date, endAt: null, allDay: true, done: new Date(s.session_date) < today0, status: "confirmed" as const, href: `/tenants/${s.tenant_id}?tab=sessions`, who: s.full_name, where: null, notes: null, assignedTo: s.entered_by_name, amount: null, recurrence: "none" as const, accompaniedBy: null, feedback: "none" as const, occurrence: false })),
      ...commitments.rows.map((c) => ({ id: c.id, source: "commitment" as const, kind: "promise", title: `${c.owner === "tenant" ? "They promised" : "We promised"}: ${c.text}`, at: c.due_on, endAt: null, allDay: true, done: c.status !== "open", status: "confirmed" as const, href: c.tenant_id ? `/tenants/${c.tenant_id}` : null, who: c.full_name, where: null, notes: null, assignedTo: null, amount: null, recurrence: "none" as const, accompaniedBy: null, feedback: "none" as const, occurrence: false })),
      ...repairs.rows.map((r) => ({ id: r.id, source: "repair" as const, kind: "maintenance", title: `Repair · ${r.issue_type}${r.room_number ? ` · ${r.room_number}` : ""}`, at: r.created_at, endAt: null, allDay: false, done: false, status: (r.assignee ? "confirmed" : "unconfirmed") as DiaryItem["status"], href: "/maintenance", who: null, where: r.room_number, notes: `Status: ${r.status}`, assignedTo: r.assignee, amount: null, recurrence: "none" as const, accompaniedBy: null, feedback: "none" as const, occurrence: false })),
      ...certs.rows.map((c) => ({ id: c.id, source: "certificate" as const, kind: "task", title: `Task: renew ${c.name} · ${c.property}`, at: c.expires_on, endAt: null, allDay: true, done: false, status: "unconfirmed" as const, href: `/properties/${c.property_id}`, who: null, where: c.property, notes: `Runs out ${c.expires_on}`, assignedTo: null, amount: null, recurrence: "none" as const, accompaniedBy: null, feedback: "none" as const, occurrence: false })),
      ...moveIns.rows.map((t) => ({ id: t.id, source: "move_in" as const, kind: "move_in", title: `Move in · ${t.full_name}${t.room_number ? ` · ${t.room_number}` : ""}`, at: t.moved_in, endAt: null, allDay: true, done: new Date(t.moved_in) < today0, status: "confirmed" as const, href: `/tenants/${t.id}`, who: t.full_name, where: t.room_number, notes: null, assignedTo: null, amount: null, recurrence: "none" as const, accompaniedBy: null, feedback: "none" as const, occurrence: false })),
      ...rent.rows.map((r) => ({ id: r.id, source: "rent_due" as const, kind: "rent_due", title: `£${Number(r.amount).toFixed(2)} rent due from ${r.full_name}`, at: iso(r.due_date), endAt: null, allDay: true, done: r.is_paid, status: "confirmed" as const, href: `/tenants/${r.tenant_id}?tab=ledger`, who: r.full_name, where: r.room_number, notes: r.is_paid ? "Paid" : "Not yet paid", assignedTo: null, amount: Number(r.amount), recurrence: "none" as const, accompaniedBy: null, feedback: "none" as const, occurrence: false })),
    ];
    raw.push(...projectedRent);
    const all: DiaryItem[] = raw.map((i) => ({ ...i, at: iso(i.at), endAt: i.endAt ? iso(i.endAt) : null, day: dayKey(i.at, i.allDay) })).filter((i) => i.day && i.day >= from && i.day <= to).sort((a, b) => a.at.localeCompare(b.at));

    const people = [...new Set(all.map((i) => i.assignedTo).filter((x): x is string => Boolean(x)))].sort();
    let items = who ? all.filter((i) => i.assignedTo === who) : all;
    if (q) items = items.filter((i) => `${i.title} ${i.who ?? ""} ${i.where ?? ""} ${i.notes ?? ""}`.toLowerCase().includes(q));
    return NextResponse.json({ from, to, items, people }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[diary:GET]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
});

/** POST — a new event: kind, title, when (start, optional end), who does it, tenant/property, status, notes. */
export const POST = withRouteHandler({ resource: "tenants", action: "create" }, async (req, _ctx, auth) => {
  if (!auth.actor.org_id) return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  const body = (await req.json().catch(() => null)) as { kind?: string; title?: string; starts_at?: string; ends_at?: string | null; tenant_id?: string | null; property_id?: string | null; notes?: string; assigned_to?: string | null; status?: string; recurrence?: string; recur_until?: string | null; accompanied_by?: string | null } | null;
  const recurrence = RECUR.has(body?.recurrence ?? "") ? body!.recurrence! : "none";
  const recurUntil = recurrence !== "none" && body?.recur_until && !Number.isNaN(Date.parse(body.recur_until)) ? body.recur_until.slice(0, 10) : null;
  const accompanied = ACCOMP.has(body?.accompanied_by ?? "") ? body!.accompanied_by! : null;
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const kind = KINDS.has(body?.kind ?? "") ? body!.kind! : "other";
  const status = STATUSES.has(body?.status ?? "") ? body!.status! : "confirmed";
  if (!title) return NextResponse.json({ error: "What is it? Give it a title." }, { status: 422 });
  if (!body?.starts_at || Number.isNaN(Date.parse(body.starts_at))) return NextResponse.json({ error: "When? Pick a date and time." }, { status: 422 });
  if (body.ends_at && (Number.isNaN(Date.parse(body.ends_at)) || Date.parse(body.ends_at) < Date.parse(body.starts_at))) return NextResponse.json({ error: "The end must be after the start." }, { status: 422 });

  // Landlord-scope write guard: if the actor has switched to a landlord, the
  // diary entry's property (if any) must belong to that landlord — otherwise
  // they'd be dropping events into another landlord's buildings.
  if (body.property_id) {
    const ok = await isPropertyInScope((sql, params) => db().query(sql, params), auth, body.property_id);
    if (!ok) return NextResponse.json({ error: "That property is not in your active landlord's portfolio." }, { status: 403 });
  }

  try {
    const { data } = await writeWithAudit({
      table: "diary_entries",
      record: { org_id: auth.actor.org_id, kind, title, starts_at: body.starts_at, ends_at: body.ends_at || null, tenant_id: body.tenant_id || null, property_id: body.property_id || null, notes: body.notes?.trim() || null, assigned_to: body.assigned_to?.trim() || null, status, recurrence, recur_until: recurUntil, accompanied_by: accompanied, created_by: auth.actor.user_name } as Record<string, unknown>,
      action: "CREATE", org_id: auth.actor.org_id, ...auth.actor,
    });
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
});
