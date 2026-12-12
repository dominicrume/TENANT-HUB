import { z } from "zod";

/**
 * Financial period locks (migration 075).
 *
 * A row in financial_period_locks closes one month for one org: once
 * present, rent_payments.payment_date and service_charges.paid_date in
 * that month are refused by the block_writes_to_locked_period trigger,
 * unless an admin opens the transaction with
 *   SET LOCAL app.override_period_lock = 'true'
 * which still records the write in audit_logs.
 */

/** YYYY-MM-01. The first of the month, always; the DB column is DATE and
 *  the unique index relies on this normalisation. */
const periodMonthString = z
  .string()
  .regex(/^\d{4}-\d{2}-01$/, "period_month must be a YYYY-MM-01 string");

/** Shape of a row read back from financial_period_locks. */
export const FinancialPeriodLockSchema = z.object({
  id: z.string().uuid(),
  org_id: z.string().uuid(),
  period_month: periodMonthString,
  locked_at: z.string(), // ISO timestamp from the DB
  locked_by: z.string().uuid().nullable(),
  note: z.string().nullable(),
});
export type FinancialPeriodLock = z.infer<typeof FinancialPeriodLockSchema>;

/** POST /api/financials/close-month body. */
export const CloseMonthRequestSchema = z.object({
  period_month: periodMonthString,
  note: z.string().max(500).optional(),
});
export type CloseMonthRequest = z.infer<typeof CloseMonthRequestSchema>;
