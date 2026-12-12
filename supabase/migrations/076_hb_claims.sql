-- ============================================================
-- 076_hb_claims.sql — track Housing Benefit CLAIMED vs RECEIVED per month.
--
-- The one question the business runs on — did BCC pay what we invoiced for
-- Shofiqul (and anyone else on UC) in October? — the system couldn't answer.
-- Up to now we tracked HB STATUS (active/in_progress/suspended) and a single
-- "claim date" + reference (migration 20260618/20260623), but nothing about
-- the money itself: how much we told BCC to pay, what they actually paid,
-- when it landed, and the gap. That's where the service leaked money quietly.
--
-- The table is per (tenant, month) — one row per claim period. A claim starts
-- with claim_amount_pence set (the amount we invoiced BCC for) and
-- received_amount_pence NULL ("awaiting receipt"). When BCC pays, the row is
-- PATCHed: received_amount_pence + received_at. If they short-pay, the
-- shortfall is visible immediately in the tenant's HB card AND rolls up into
-- the monthly council report's variance total.
--
-- Pence (bigint), not pounds (numeric) — same money convention the rest of
-- the ledger follows wherever precision matters (audit, projections). The
-- UI formats; the row stores the integer.
-- Additive; idempotent; follows the same org_scoping-via-tenant pattern as
-- rent_payments (migration 019) and service_charges, so the RLS shape plus
-- the landlord-scope helper's `viaTenant` mode already know what to do.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.hb_claims (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  claim_month             DATE NOT NULL,                       -- first day of the month this claim covers
  claim_amount_pence      BIGINT NOT NULL CHECK (claim_amount_pence >= 0),
  received_amount_pence   BIGINT          CHECK (received_amount_pence IS NULL OR received_amount_pence >= 0),
  received_at             DATE,
  bcc_reference           TEXT,
  notes                   TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by              UUID REFERENCES public.profiles(id), -- profiles is this project's users table (001_initial_schema.sql)
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, claim_month)
);

-- Dashboard + card queries filter on tenant_id and order newest-first by
-- claim_month. A composite index serves both.
CREATE INDEX IF NOT EXISTS idx_hb_claims_tenant_month
  ON public.hb_claims (tenant_id, claim_month);

-- updated_at trigger — uses the same set_updated_at() function the rest of
-- the schema uses (defined in 001_initial_schema.sql, reused everywhere).
DROP TRIGGER IF EXISTS trigger_hb_claims_updated_at ON public.hb_claims;
CREATE TRIGGER trigger_hb_claims_updated_at
  BEFORE UPDATE ON public.hb_claims
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- RLS: shape mirrors rent_payments (019) and service_charges (032) — no org_id
-- of its own, scoped through tenants.org_id via the visible_tenant_ids() helper.
-- The helper handles the "support worker only sees their assigned tenants"
-- case already; we inherit it for free.
ALTER TABLE public.hb_claims ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org_hb_claims_read" ON public.hb_claims;
CREATE POLICY "org_hb_claims_read" ON public.hb_claims FOR SELECT
  USING (tenant_id IN (SELECT public.visible_tenant_ids()));

DROP POLICY IF EXISTS "org_hb_claims_insert" ON public.hb_claims;
CREATE POLICY "org_hb_claims_insert" ON public.hb_claims FOR INSERT
  WITH CHECK (
    tenant_id IN (SELECT id FROM public.tenants WHERE org_id = public.get_my_org_id())
    AND public.get_my_role() IN ('admin', 'manager', 'support_worker')
  );

DROP POLICY IF EXISTS "org_hb_claims_update" ON public.hb_claims;
CREATE POLICY "org_hb_claims_update" ON public.hb_claims FOR UPDATE
  USING (
    tenant_id IN (SELECT id FROM public.tenants WHERE org_id = public.get_my_org_id())
    AND public.get_my_role() IN ('admin', 'manager', 'support_worker')
  );

DROP POLICY IF EXISTS "org_hb_claims_delete" ON public.hb_claims;
CREATE POLICY "org_hb_claims_delete" ON public.hb_claims FOR DELETE
  USING (
    tenant_id IN (SELECT id FROM public.tenants WHERE org_id = public.get_my_org_id())
    AND public.get_my_role() = 'admin'
  );

NOTIFY pgrst, 'reload schema';
