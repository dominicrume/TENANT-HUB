/**
 * Shared date-normalisation helpers for HTML <input type="date"> fields (117).
 *
 * Why: pg deserialises DATE columns as JS Date, which JSON.stringify writes as
 * ISO "2026-10-02T00:00:00.000Z". <input type="date"> rejects anything that
 * isn't exactly YYYY-MM-DD and silently renders empty. Staff opens an edit
 * form, sees empty fields, assumes nothing is on file, saves without retyping,
 * schema requires a past date → save fails. Commit 115 fixed this on the
 * tenant edit page; the QA audit on 2026-12-03 found the same latent bug in
 * the intake review flow, the Reliance intake tab, and the support plan tab.
 * One shared helper, one normalisation pass at every "server data lands in
 * form state" site, closes the whole class.
 */

/** The set of form keys that need to be re-shaped to YYYY-MM-DD when loaded
 *  from the server. Add a new key here when a new date field surfaces in any
 *  form — exhaustive list is better than per-file DATE_FIELDS drift. */
export const DATE_INPUT_FIELDS = [
  "dob",
  "moved_in",
  "date_entry_uk",
  "hb_claim_date",
  "initial_date",
  "review_date",
  "date_of_assessment",
] as const;

/** Convert anything that might be a date into the YYYY-MM-DD string <input
 *  type="date"> accepts. Returns "" for nullish or unparseable input. */
export function toDateInput(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    const m = v.match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1]!;
    const d = new Date(v);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    return "";
  }
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  return "";
}

/** Normalise every known date key on an object in place of a copy. Use at the
 *  edge of server reads: setData(normaliseDates(payload, DATE_INPUT_FIELDS)). */
export function normaliseDates<T extends Record<string, unknown>>(obj: T, keys: readonly string[] = DATE_INPUT_FIELDS): T {
  const out = { ...obj } as Record<string, unknown>;
  for (const k of keys) {
    if (k in out && out[k] != null) out[k] = toDateInput(out[k]);
  }
  return out as T;
}
