/**
 * doc-hash-chain.schema.ts — Zod shape for migration 078.
 *
 * H4 binds every signed post-intake document to the previous link in a
 * per-tenant chain, starting from tenant_signature_hash. The chain is
 * canonicalised as `chain_hash = SHA256(prev_hash || content_sha256)`.
 *
 * The kinds listed here are the only file types that get chained; non-signed
 * uploads (ID scans, photos, reference letters) stay off the chain.
 */
import { z } from "zod";

/** The subset of tenant-file kinds where tamper-detection matters. */
export const SIGNED_DOC_KINDS = [
  "support_agreement",
  "tenancy_agreement",
  "excluded_licence",
  "extended_licence",
  "authorisation_licence",
  "key_facts",
  "consent",
  "service_charge",
] as const;

export const SignedDocKindSchema = z.enum(SIGNED_DOC_KINDS);
export type SignedDocKind = z.infer<typeof SignedDocKindSchema>;

const Sha256HexSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, "content_sha256 must be a 64-char lowercase hex string");

export const DocumentHashChainEntrySchema = z.object({
  id:             z.string().uuid(),
  tenant_id:      z.string().uuid(),
  file_id:        z.string().uuid(),
  file_kind:      z.string(),
  content_sha256: Sha256HexSchema,
  prev_hash:      z.string().min(1),
  chain_hash:     Sha256HexSchema,
  sequence:       z.number().int().positive(),
  created_at:     z.string(),
  created_by:     z.string().uuid().nullable().optional(),
});
export type DocumentHashChainEntry = z.infer<typeof DocumentHashChainEntrySchema>;

export const AppendToChainRequestSchema = z.object({
  tenant_id:      z.string().uuid(),
  file_id:        z.string().uuid(),
  file_kind:      SignedDocKindSchema,
  content_sha256: Sha256HexSchema,
});
export type AppendToChainRequest = z.infer<typeof AppendToChainRequestSchema>;

/** The shape the /api/tenants/[id]/doc-chain GET route returns. */
export const DocChainVerifyResponseSchema = z.object({
  valid:    z.boolean(),
  brokenAt: z.number().int().positive().optional(),
  entries:  z.array(DocumentHashChainEntrySchema),
});
export type DocChainVerifyResponse = z.infer<typeof DocChainVerifyResponseSchema>;

/** Does this file kind get chained? Callers use this at the upload site. */
export function isSignedDocKind(kind: string): kind is SignedDocKind {
  return (SIGNED_DOC_KINDS as readonly string[]).includes(kind);
}
