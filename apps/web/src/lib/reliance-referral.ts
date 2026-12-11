/**
 * 155 — Reliance intake → tenants.referral_source mapper.
 *
 * The Reliance intake pack carries a free-text "Referred from" field that
 * people type ad-hoc ("Self", "DWP", "Probation officer", "Facebook ad"…).
 * Station 1 of the Journey ("lead_received") turns green when the canonical
 * tenants.referral_source is one of three keys: self_referred,
 * professionally_referred, via_advert. Map the free text into that enum so
 * saving the intake auto-ticks the station — a human never has to re-pick
 * what they already typed in the pack.
 *
 * Only called when the form being saved is the reliance-intake-pack, and
 * only overwrites tenants.referral_source when it is NULL (never clobber a
 * value already set by a human — see POST handler in forms/route.ts).
 */
export type ReferralSourceKey = "self_referred" | "professionally_referred" | "via_advert";

export function mapReferralSource(referredFrom: string | null | undefined): ReferralSourceKey | null {
  if (!referredFrom) return null;
  const s = String(referredFrom).toLowerCase().trim();
  if (!s) return null;
  if (s.includes("self")) return "self_referred";
  if (s.includes("advert") || s.includes("online") || s.includes("google") || s.includes("facebook")) return "via_advert";
  // Any other non-empty value (council, probation, social worker, DWP, charity, GP, hospital…) = professional.
  return "professionally_referred";
}
