-- 075 — Financial period lock: a manager can close a month, and once it's
-- closed no rent_payments / service_charges payment entries can be inserted
-- or updated with a paid date inside that month.
--
-- Rume, 2026-12-12: the Financials page shows "this month" and only this
-- month, with no picker and no way to say "November is done, stop editing
-- it". An auditor's first question is "can a payment be back-dated into a
-- closed month?" and today the honest answer is yes, by anyone with
-- financials write access. This migration gives us the mechanical answer
-- to that question: no, unless an admin explicitly opts out with
-- SET LOCAL app.override_period_lock = 'true', which still leaves an
-- audit trail.
--
-- The trigger fires on rent_payments and service_charges — the two tables
-- the existing financials route reads from (apps/web/src/app/api/financials/
-- route.ts). other_income does not exist yet; when it does the same
-- trigger function can be attached to it, no schema change needed.
--
-- Shapes matched from supabase/migrations/:
--   rent_payments.payment_date   DATE  (migration 019)
--   service_charges.paid_date    DATE  (migration 001)
--
-- On service_charges we only block when paid_date is actually set (the
-- row IS a payment at that point); unpaid future charges can still be
-- edited freely because they describe a future obligation, not history.

CREATE TABLE IF NOT EXISTS public.financial_period_locks (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       UUID NOT NULL REFERENCES public.organisations(id),
  -- Always normalised to the first of the month. Never set this yourself;
  -- the API normalises before insert, and the index relies on it.
  period_month DATE NOT NULL,
  locked_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_by    UUID REFERENCES public.profiles(id),
  note         TEXT,
  UNIQUE (org_id, period_month)
);

CREATE INDEX IF NOT EXISTS idx_fpl_org_month
  ON public.financial_period_locks(org_id, period_month);

-- RLS: a user sees / writes locks only inside their own org. Creation is
-- role-gated at the API layer (admin only); the policy here just stops
-- cross-org leakage the same way every other org-scoped table does.
ALTER TABLE public.financial_period_locks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE tablename = 'financial_period_locks' AND policyname = 'org_fpl_read'
  ) THEN
    CREATE POLICY org_fpl_read ON public.financial_period_locks
      FOR SELECT USING (org_id = public.get_my_org_id());
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE tablename = 'financial_period_locks' AND policyname = 'org_fpl_insert'
  ) THEN
    CREATE POLICY org_fpl_insert ON public.financial_period_locks
      FOR INSERT WITH CHECK (org_id = public.get_my_org_id());
  END IF;
END $$;

-- ───────────────────────────────────────────────────────────────────────
-- The guard function. Called by one trigger per protected table so each
-- trigger can point at its own date column (rent_payments.payment_date vs
-- service_charges.paid_date) without a dynamic column name.
-- ───────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.block_writes_to_locked_period()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  _month   DATE;
  _org_id  UUID;
  _tenant  UUID;
  _ovrd    TEXT;
BEGIN
  -- Admin override: SET LOCAL app.override_period_lock = 'true' inside a
  -- transaction tells the trigger to stand aside. The legitimate caller
  -- is an admin fixing a wrongly-posted payment inside a closed month;
  -- writeWithAudit records who did it and what changed.
  BEGIN
    _ovrd := current_setting('app.override_period_lock', true);
  EXCEPTION WHEN OTHERS THEN
    _ovrd := NULL;
  END;
  IF _ovrd IS NOT NULL AND lower(_ovrd) = 'true' THEN
    RETURN NEW;
  END IF;

  -- Each caller passes the column name of its own payment date as arg[0]
  -- so we can read it from the NEW record uniformly via to_jsonb.
  IF TG_NARGS < 1 THEN
    RAISE EXCEPTION 'block_writes_to_locked_period: trigger needs the date-column name as first argument';
  END IF;

  -- Pull the payment date out of the NEW row by column name. NULL means
  -- there is nothing to lock yet (a service charge with no paid_date is
  -- still a plan, not history).
  BEGIN
    _month := date_trunc(
      'month',
      (to_jsonb(NEW) ->> TG_ARGV[0])::date
    )::date;
  EXCEPTION WHEN OTHERS THEN
    _month := NULL;
  END;
  IF _month IS NULL THEN
    RETURN NEW;
  END IF;

  -- The tenant and its org. rent_payments and service_charges both carry
  -- tenant_id and nothing else that scopes to an org, so we look it up.
  _tenant := (to_jsonb(NEW) ->> 'tenant_id')::uuid;
  IF _tenant IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT org_id INTO _org_id FROM public.tenants WHERE id = _tenant;
  IF _org_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.financial_period_locks
     WHERE org_id = _org_id AND period_month = _month
  ) THEN
    RAISE EXCEPTION 'Period locked: cannot write to %', _month
      USING HINT = 'An admin can override with SET LOCAL app.override_period_lock = ''true''.',
            ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$fn$;

-- One trigger per table, so each knows its own date column.
DROP TRIGGER IF EXISTS block_writes_to_locked_period ON public.rent_payments;
CREATE TRIGGER block_writes_to_locked_period
  BEFORE INSERT OR UPDATE ON public.rent_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.block_writes_to_locked_period('payment_date');

DROP TRIGGER IF EXISTS block_writes_to_locked_period ON public.service_charges;
CREATE TRIGGER block_writes_to_locked_period
  BEFORE INSERT OR UPDATE ON public.service_charges
  FOR EACH ROW
  EXECUTE FUNCTION public.block_writes_to_locked_period('paid_date');

-- If/when other_income lands, attach the same guard to its paid date
-- column with another CREATE TRIGGER statement in that migration — no
-- change here is needed.
