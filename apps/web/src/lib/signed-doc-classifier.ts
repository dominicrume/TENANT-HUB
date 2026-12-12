/**
 * signed-doc-classifier.ts — map an uploaded tenant document's `type` /
 * `name` string onto one of the SIGNED_DOC_KINDS (migration 078, H4).
 *
 * The chain only tracks legal / consent documents where tamper-detection
 * matters: licences, consents, the service-charge agreement, the Housing
 * Benefit claim pack's signed forms, etc. Everything else (ID scans,
 * photos, proof of income) returns null and stays off the chain.
 *
 * The sign-up pack uses free-ish slot names ("Excluded licence agreement",
 * "New extended licence agreement", "Fire evacuation form"); this
 * classifier is deliberately forgiving on the input side.
 */
import { isSignedDocKind, type SignedDocKind } from "@tenant-hub/validation";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Longer, more specific patterns win — match in order. */
const PATTERNS: Array<{ kind: SignedDocKind; needles: string[] }> = [
  // Service-charge agreement (covers "Weekly service charge agreement").
  { kind: "service_charge", needles: ["servicecharge"] },
  // The four PDF-only licence/authorisation slots.
  { kind: "excluded_licence", needles: ["excludedlicence", "excludedlicense"] },
  { kind: "extended_licence", needles: ["extendedlicence", "extendedlicense", "newextendedlicence"] },
  { kind: "authorisation_licence", needles: ["authorisationletter", "authorizationletter", "authorisationform", "authorizationform", "authorisation"] },
  { kind: "key_facts", needles: ["licencekeyfacts", "licensekeyfacts", "keyfacts", "keyfact"] },
  // Support agreement (Reliance support plan + signature).
  { kind: "support_agreement", needles: ["supportagreement", "supportplanagreement"] },
  // Tenancy agreement (generic licence agreement — the client sometimes
  // uses "tenancy agreement" for the excluded licence; matched LAST so
  // more specific licence kinds win above).
  { kind: "tenancy_agreement", needles: ["tenancyagreement", "licenceagreement", "licenseagreement"] },
  // Named consents — fire evacuation, confidentiality / data protection, etc.
  { kind: "consent", needles: ["fireevacuation", "confidentiality", "dataprotection", "consentform", "consent"] },
];

/**
 * Classify an uploaded document's name against the SIGNED_DOC_KINDS.
 * Returns null when the upload isn't a signed legal/consent doc — the
 * caller then skips the chain append.
 */
export function classifySignedDocKind(name: string): SignedDocKind | null {
  if (!name) return null;
  const n = norm(name);
  if (!n) return null;
  for (const { kind, needles } of PATTERNS) {
    if (needles.some((needle) => n.includes(needle))) return kind;
  }
  // Allow callers to pass the canonical kind string directly (e.g. API
  // routes that already know what they're uploading).
  if (isSignedDocKind(name)) return name;
  return null;
}

/**
 * Convenience: the full ordered list used in tests and for documenting
 * what IS chained. Non-signed kinds (ID, photo, proof-of-income) are
 * absent on purpose.
 */
export const CHAINED_PATTERNS = PATTERNS;
