/**
 * hb-claim.schema — Housing Benefit claim / receipt tracking (migration 076).
 *
 * One row per (tenant, month). Money is stored in pence (bigint column) to
 * match the rest of the audit/ledger surfaces where precision matters;
 * display components do the formatting (lib/format).
 *
 * The three operational shapes:
 *   - CreateHBClaim: open a new claim for a tenant/month, with the claimed
 *     amount and optional BCC reference (BCC's own case/claim number).
 *   - RecordReceipt: BCC has paid; log the actual amount received and the
 *     day it landed. Variance is derived, not stored.
 *   - UpdateHBClaim: edit any field on the row (admin/manager corrections).
 *
 * Status is a derivation, not a column — a claim is "Awaiting receipt" when
 * received_amount_pence is null, "Received" when it equals claim_amount_pence,
 * and "Short-paid £X" otherwise. See the HBClaimsCard component for the one
 * place that derivation lives.
 */
import { z } from "zod";

/** The row as it comes back from the DB. */
export const HBClaimSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  claim_month: z.string(), // ISO date — first-of-month
  claim_amount_pence: z.number().int().nonnegative(),
  received_amount_pence: z.number().int().nonnegative().nullable(),
  received_at: z.string().nullable(), // ISO date
  bcc_reference: z.string().nullable(),
  notes: z.string().nullable(),
  created_at: z.string(),
  created_by: z.string().uuid().nullable(),
  updated_at: z.string(),
});
export type HBClaim = z.infer<typeof HBClaimSchema>;

/**
 * Create a claim. claim_month MUST be the first of the month —
 * the DB has UNIQUE (tenant_id, claim_month) so any day-of-month
 * drift would silently create a duplicate row.
 */
export const CreateHBClaimSchema = z.object({
  tenant_id: z.string().uuid(),
  claim_month: z.string().regex(/^\d{4}-\d{2}-01$/, "claim_month must be YYYY-MM-01"),
  claim_amount_pence: z.number().int().nonnegative(),
  bcc_reference: z.string().min(1).max(200).optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});
export type CreateHBClaim = z.infer<typeof CreateHBClaimSchema>;

/** Record a receipt against an existing claim (BCC has paid). */
export const RecordReceiptSchema = z.object({
  received_amount_pence: z.number().int().nonnegative(),
  received_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "received_at must be YYYY-MM-DD"),
  notes: z.string().max(2000).optional().nullable(),
});
export type RecordReceipt = z.infer<typeof RecordReceiptSchema>;

/** Generic update — any field editable, all optional. */
export const UpdateHBClaimSchema = z.object({
  claim_amount_pence: z.number().int().nonnegative().optional(),
  received_amount_pence: z.number().int().nonnegative().nullable().optional(),
  received_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  bcc_reference: z.string().max(200).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
}).refine((v) => Object.keys(v).length > 0, { message: "No fields to update" });
export type UpdateHBClaim = z.infer<typeof UpdateHBClaimSchema>;

/** Derivation — status + variance from a claim row. Pure. */
export function deriveHBClaimStatus(c: Pick<HBClaim, "claim_amount_pence" | "received_amount_pence">): {
  status: "awaiting" | "received" | "short" | "over";
  variance_pence: number;
} {
  if (c.received_amount_pence === null || c.received_amount_pence === undefined) {
    return { status: "awaiting", variance_pence: 0 };
  }
  const variance = c.received_amount_pence - c.claim_amount_pence;
  if (variance === 0) return { status: "received", variance_pence: 0 };
  if (variance < 0) return { status: "short", variance_pence: variance };
  return { status: "over", variance_pence: variance };
}
