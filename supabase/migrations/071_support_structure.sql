-- 071: Structured support sessions (Rume walkthrough 2026-12-03).
-- The initial-assessment catalog Rume described ALREADY exists —
-- SUPPORT_PLAN_PRESETS (packages/validation/src/support-plan.schema.ts) carries
-- 25 objectives in 5 categories (Banking, GP, Dentist, Mental health,
-- Employment, Leisure, etc.) with an `active` boolean per objective per
-- tenant. That IS the "support areas they've said yes to". This migration
-- only adds the two sessions pieces on top:
--
--   1) `kind` / `mode` / `attended` / `everything_ok` / `duration_minutes`
--      on sessions so the ~1-hour Support session and the ~15-min Wellbeing
--      check can be stored side by side without a new table.
--   2) `session_area_notes` — one row per objective touched in a support
--      session, so the "Golden Thread" follow-up prompt can show "last
--      session covered Banking, GP" and the form can render a note box per
--      active objective.
--
-- objective_id is TEXT (matches the "aew-bank", "bh-gp" etc. strings in the
-- validation presets), not a UUID foreign key — no normalisation gain from
-- a side table that just mirrors the presets and would drift against them.

-- ── Sessions: extend the existing table ─────────────────────────────────
ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS kind          TEXT,
  ADD COLUMN IF NOT EXISTS mode          TEXT,
  ADD COLUMN IF NOT EXISTS attended      BOOLEAN,
  ADD COLUMN IF NOT EXISTS everything_ok BOOLEAN,
  ADD COLUMN IF NOT EXISTS duration_minutes INTEGER;

DO $$ BEGIN
  ALTER TABLE public.sessions ADD CONSTRAINT sessions_kind_check CHECK (kind IS NULL OR kind IN ('support_session','wellbeing_check'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.sessions ADD CONSTRAINT sessions_mode_check CHECK (mode IS NULL OR mode IN ('in_person','phone','text','video'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Per-objective notes on a support session ────────────────────────────
-- A support session has one row here per active objective the worker
-- touched. If only 'aew-bank' and 'bh-gp' were covered this week, two rows.
-- Other active objectives don't produce empty rows (empty ≠ "not covered").
CREATE TABLE IF NOT EXISTS public.session_area_notes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id   UUID NOT NULL REFERENCES public.sessions(id) ON DELETE CASCADE,
  objective_id TEXT NOT NULL,                        -- e.g. 'aew-bank', 'bh-gp' (SUPPORT_PLAN_PRESETS)
  notes        TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, objective_id)
);
CREATE INDEX IF NOT EXISTS idx_session_area_notes_session ON public.session_area_notes (session_id);
CREATE INDEX IF NOT EXISTS idx_session_area_notes_obj     ON public.session_area_notes (objective_id);
