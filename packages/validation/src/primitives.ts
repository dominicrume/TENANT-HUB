/**
 * UK-specific validated primitives.
 * These are the canonical definitions — typed ONCE here, used everywhere.
 */
import { z } from "zod";

export const NinoSchema = z
  .string()
  .regex(/^[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]$/i, "Invalid National Insurance Number. Please enter a valid NINO (e.g. QQ 12 34 56 A).")
  .transform(v => v.replace(/\s/g, "").toUpperCase());

// International phone — accepts numbers from all countries (per the forms brief:
// "allow the number population to accept all countries"). Optional leading +,
// digits with spaces/hyphens/parentheses, 7–20 chars. UkPhoneSchema kept as an
// alias so existing imports keep working.
export const PhoneSchema = z
  .string()
  .regex(/^\+?[\d\s().-]{7,20}$/, "Invalid phone number. Please enter a valid number (e.g. +44 7700 900000).");
export const UkPhoneSchema = PhoneSchema;

/**
 * UkDateSchema — normalises a UK-style date to YYYY-MM-DD.
 *
 * 121 — the earlier preprocess passed slash-separated dates straight to
 * `new Date()`, which interprets "02/10/1990" as **February 10** (US order).
 * UK staff mean **10 October**; they'd see a silently-wrong DOB. The order
 * here is: already YYYY-MM-DD → keep; DD/MM/YYYY or DD-MM-YYYY explicit
 * UK-order parse; "DD MMM YYYY" (e.g. "10 Oct 1990") → via Date; last
 * resort any other Date-parseable string, with month and day re-assembled
 * in UK order so there's no silent flip.
 */
export const UkDateSchema = z.preprocess((v) => {
  if (typeof v !== "string") return v;
  const s = v.trim().replace(/(st|nd|rd|th)/gi, "");
  // Already canonical.
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // UK slash/dash: DD/MM/YYYY or DD-MM-YYYY. Interpret as UK order.
  const uk = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})$/);
  if (uk) {
    const day = parseInt(uk[1]!, 10);
    const month = parseInt(uk[2]!, 10);
    let year = parseInt(uk[3]!, 10);
    if (year < 100) year += year > 50 ? 1900 : 2000; // "90" → 1990, "10" → 2010
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year.toString().padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  // "10 Oct 1990", "10 October 1990" etc. — let the JS parser handle; month
  // comes from a word so there's no US-vs-UK ambiguity.
  if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(s)) {
    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) {
      const y = parsed.getFullYear();
      const m = String(parsed.getMonth() + 1).padStart(2, '0');
      const d = String(parsed.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  // Other shapes (ISO datetime with time, etc.) — strip to date-only if ISO.
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})T/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  // Fail closed rather than silently flipping day/month. Z's regex below
  // will reject this, which the form surfaces as a validation error.
  return s;
}, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD format (e.g. 1990-01-31)."));

/**
 * UkPastDateSchema — a valid UK date THAT IS NOT IN THE FUTURE and not before
 * 1900-01-01. Use for DOB / moved_in / date_entry_uk / any "when this
 * happened" field. The plain UkDateSchema was accepting dates like
 * 2050-01-15 through forms, letting staff mistype a DOB and poison the
 * record (QA audit 2026-10-28, B3). Keep UkDateSchema for forward-looking
 * fields (viewings, certificate renewal, tenancy end).
 */
export const UkPastDateSchema = UkDateSchema.refine(
  (iso) => {
    const d = new Date(iso + "T00:00:00Z");
    if (isNaN(d.getTime())) return false;
    const now = new Date();
    const lowerBound = new Date("1900-01-01T00:00:00Z");
    return d <= now && d >= lowerBound;
  },
  { message: "Date can't be in the future or before 1900." },
);

export const UkPostcodeSchema = z
  .string()
  .regex(/^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/i, "Invalid UK postcode. Please enter a valid postcode (e.g. SW1A 1AA).")
  .transform(v => v.toUpperCase());

export const MoneyGbpSchema = z.preprocess(
  (v) => (typeof v === "string" ? parseFloat(v.replace(/[^0-9.-]+/g, "")) : v),
  z.number().nonnegative("Amount cannot be negative")
);

export type Nino = z.infer<typeof NinoSchema>;
export type UkPhone = z.infer<typeof UkPhoneSchema>;
export type UkDate = z.infer<typeof UkDateSchema>;
export type MoneyGbp = z.infer<typeof MoneyGbpSchema>;
