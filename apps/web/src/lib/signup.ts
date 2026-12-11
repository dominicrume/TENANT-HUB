/**
 * The sign-up pack — station 3 — as Reliance / Ash Shahada / Dawson keep it
 * on their drive: seven SECTION folders (Osama's Synology, photographed
 * 2026-10-14). Sections 3–6 are empty today and stay in the pack because
 * "it's the way we're asked to do it". `form` points at the in-app form
 * that produces that document (print / save as PDF); `pdf` marks the ones
 * that must also exist as a PDF. Templates with the landlord's letterhead
 * are coming from Osama; until then every slot can be filled by upload.
 */
export interface SignupSlot {
  name: string;
  pdf?: boolean;
  /** Tab key to open on the tenant page. */
  form?: string;
  /** 141 — optional second argument to onOpenTab: the inner step inside a
   *  multi-step tab (e.g. the Reliance Intake tab's internal steps are
   *  "dashboard" | "referral" | "missing-person" | "consents"). Lets the
   *  signup pack deep-link straight to the right sub-page instead of
   *  dumping the user on a tab's default view. */
  subStep?: string;
  aliases?: string[];
  /** 147 — Rume, 2026-12-10: "the dynamic nature of the form is not
   *  coming out yet." A slot used to count as "on file" ONLY when an
   *  uploaded document matched it by name. That meant a form the staff
   *  member just filled digitally (Personal Details, Missing Person,
   *  every Reliance consent) still showed "Not on file yet" on the
   *  Sign-up pack. Each digital form that produces an on-file equivalent
   *  now names the key check here, and the pack reflects completion
   *  without a paper step in between. */
  digitalKey?:
    | "personal"             // tenant record has core fields
    | "missing_person"       // reliance pack missing_person has signature or key fields
    | "fire_evacuation"      // reliance pack consents.fire_evacuation signed
    | "data_protection"      // reliance pack consents.data_protection signed
    | "service_charge"       // reliance pack consents.service_charge_agreement signed
    | "referral"             // reliance pack referral.date_of_assessment set
    // 153 — the four PDF-only licence/authorisation slots are now digital
    // forms under reliance-intake?step=licences. Each has its own signed_by
    // predicate so the Sign-up pack ticks itself off when the tenant signs.
    | "excluded_licence"
    | "extended_licence"
    | "authorisation"
    | "key_facts";
}
export interface SignupSection { n: 1 | 2 | 3 | 4 | 5 | 6 | 7; title: string; slots: SignupSlot[] }

export const SIGNUP_SECTIONS: SignupSection[] = [
  { n: 1, title: "Sign-up forms", slots: [
    // 154 — Rume, 2026-12-11: three legacy slots removed from section 1.
    // "File contents" was the paper folder index, maps to no real data in
    // the app. "Support checklist" is superseded by the Journey stations
    // (every station already has its own evidence rule). "NIL income form"
    // is captured on the Referral & initial assessment (financial step)
    // already. Keeping them around just produced permanent "Not on file"
    // ghosts on the pack.
    { name: "Personal details form", form: "personal", digitalKey: "personal" },
    // 141 — Rume, 2026-12-10: "it's crazy that I'm even saying… no forms
    // attached to all these different places." 116 stubbed these because
    // the sub-steps didn't exist yet; 138/139/140 built them. Rewired now.
    { name: "Missing persons form", form: "reliance-intake", subStep: "missing-person", digitalKey: "missing_person" },
    { name: "Excluded licence agreement", form: "reliance-intake", subStep: "licences", aliases: ["licence agreement", "tenancy agreement"], digitalKey: "excluded_licence" },
    { name: "New extended licence agreement", form: "reliance-intake", subStep: "licences", aliases: ["extended licence"], digitalKey: "extended_licence" },
    { name: "Authorisation form", form: "reliance-intake", subStep: "licences", aliases: ["authorisation letter", "authorization"], digitalKey: "authorisation" },
    { name: "Fire evacuation form", form: "reliance-intake", subStep: "consents", digitalKey: "fire_evacuation" },
    { name: "Confidentiality form", form: "reliance-intake", subStep: "consents", aliases: ["confidentiality"], digitalKey: "data_protection" },
    { name: "Weekly service charge agreement", form: "reliance-intake", subStep: "consents", aliases: ["service charge agreement"], digitalKey: "service_charge" },
    { name: "Licence key facts", form: "reliance-intake", subStep: "licences", aliases: ["key fact"], digitalKey: "key_facts" },
  ] },
  { n: 2, title: "Assessment", slots: [
    // 141 — Referral & initial assessment is a step inside the Reliance Intake
    // tab (step="referral"); wire it up. Risk assessment stays upload-only
    // until a digital form exists for it.
    { name: "Referral initial assessment", form: "reliance-intake", subStep: "referral", aliases: ["initial assessment", "initial risk assessment"], digitalKey: "referral" },
    { name: "Risk assessment" },
  ] },
  { n: 3, title: "Section 3", slots: [] },
  { n: 4, title: "Section 4", slots: [] },
  { n: 5, title: "Section 5", slots: [] },
  { n: 6, title: "Section 6", slots: [] },
  { n: 7, title: "Housing benefit claim", slots: [
    { name: "ID", aliases: ["passport", "brp", "driving licence"] },
    { name: "Proof of benefit", aliases: ["proof of income", "universal credit", "pension"] },
    { name: "Photo" },
    { name: "Housing Benefit form", aliases: ["hb form"] },
  ] },
];

/** Does a filed document name satisfy a slot? Prefix on the slot name, or any alias anywhere in the name. */
export function slotMatches(slot: SignupSlot, docName: string): boolean {
  const n = docName.toLowerCase();
  if (n.startsWith(slot.name.toLowerCase())) return true;
  return (slot.aliases ?? []).some((a) => n.includes(a.toLowerCase()));
}

/** 147 — Does the digital form behind this slot contain enough data to
 *  consider the slot "on file", even without a scanned upload? Keeps the
 *  per-slot predicates in one place so they're testable and the component
 *  only needs to pass the tenant + the Reliance pack snapshot. */
export interface SignupDigitalCtx {
  tenant: {
    full_name?: string | null;
    dob?: string | null;
    nino?: string | null;
    mobile?: string | null;
    address?: string | null;
    postcode?: string | null;
  } | null;
  /** reliance-intake-pack.data — raw pack JSON, nullable before first save. */
  pack: {
    referral?: { date_of_assessment?: string | null; first_name?: string | null } | null;
    missing_person?: {
      signed_by?: string | null;
      height?: string | null;
      next_of_kin_name?: string | null;
    } | null;
    consents?: {
      data_protection_signed_by?: string | null;
      fire_evacuation_signed_by?: string | null;
      service_charge_agreement_signed_by?: string | null;
    } | null;
    licences?: {
      excluded_licence_signed_by?: string | null;
      extended_licence_signed_by?: string | null;
      authorisation_signed_by?: string | null;
      key_facts_signed_by?: string | null;
    } | null;
  } | null;
}

export function slotCompleteDigitally(slot: SignupSlot, ctx: SignupDigitalCtx): boolean {
  if (!slot.digitalKey) return false;
  const t = ctx.tenant;
  const p = ctx.pack;
  switch (slot.digitalKey) {
    case "personal":
      // Personal Details counts as "on file" when the core identifiers are
      // present — what the paper Personal Details page actually captures.
      return Boolean(t?.full_name && t?.dob);
    case "missing_person":
      // Signed by the tenant OR populated beyond the auto-seeded name fields.
      return Boolean(p?.missing_person?.signed_by || p?.missing_person?.height || p?.missing_person?.next_of_kin_name);
    case "fire_evacuation":
      return Boolean(p?.consents?.fire_evacuation_signed_by);
    case "data_protection":
      return Boolean(p?.consents?.data_protection_signed_by);
    case "service_charge":
      return Boolean(p?.consents?.service_charge_agreement_signed_by);
    case "referral":
      return Boolean(p?.referral?.date_of_assessment || p?.referral?.first_name);
    case "excluded_licence":
      return Boolean(p?.licences?.excluded_licence_signed_by);
    case "extended_licence":
      return Boolean(p?.licences?.extended_licence_signed_by);
    case "authorisation":
      return Boolean(p?.licences?.authorisation_signed_by);
    case "key_facts":
      return Boolean(p?.licences?.key_facts_signed_by);
    default:
      return false;
  }
}

export const REFERRAL_SOURCES = [
  { key: "self_referred", label: "Self-referred", hint: "They came to us themselves" },
  { key: "professionally_referred", label: "Professionally referred", hint: "Council, charity, support service, agency" },
  { key: "via_advert", label: "Via advert", hint: "Saw our advertising" },
] as const;
export type ReferralSource = (typeof REFERRAL_SOURCES)[number]["key"];
