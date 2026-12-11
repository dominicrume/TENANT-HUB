-- 074 — Certificates get a lifecycle, not just a date pair.
--
-- Rume, 2026-12-11: "This piece of paperwork: what should actually be
-- optimized here? Our paperwork for property — I'm just missing, missing,
-- missing, missing, missing, missing." The dashboard was showing 81
-- identical red cert rows across 9 properties with no way to triage.
--
-- The matrix model (001/035) only tracked issued_on + expires_on + a URL.
-- That's enough to compute red/amber/green, but nothing else — no WHO
-- signed it off, no WHO is responsible for chasing it, no record of when
-- we last asked the landlord for it.
--
-- This migration adds the fields that turn "81 red cells" into a real
-- renewal workflow, and the one-shot upload-link pair the landlord uses to
-- send a cert back without logging in (same pattern as 052 on
-- property_documents, 72h window instead of 14d because a certificate
-- chase is a sharper ask than a standing document request).

ALTER TABLE public.certificates
  ADD COLUMN IF NOT EXISTS issuer_name             TEXT,
  ADD COLUMN IF NOT EXISTS issuer_contact          TEXT,
  ADD COLUMN IF NOT EXISTS responsibility          TEXT NOT NULL DEFAULT 'landlord',
  ADD COLUMN IF NOT EXISTS last_chased_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS upload_token_hash       TEXT,
  ADD COLUMN IF NOT EXISTS upload_token_expires_at TIMESTAMPTZ;

-- The constraint carries the invariant: a cert is either in-house
-- (managing_agent — the field team handles it) or someone else's job
-- (landlord — chase them). Any other value is a bug.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'certificates_responsibility_check'
  ) THEN
    ALTER TABLE public.certificates
      ADD CONSTRAINT certificates_responsibility_check
      CHECK (responsibility IN ('landlord', 'managing_agent'));
  END IF;
END $$;

-- Backfill: every pre-existing row is landlord-responsibility by default
-- (that's the common case — gas safety, EICR, EPC all sit with the
-- freeholder on an HMO). Managers flip individual rows to managing_agent
-- when they take it on themselves. The DEFAULT above covers new inserts;
-- this UPDATE touches the historical ones.
UPDATE public.certificates
   SET responsibility = 'landlord'
 WHERE responsibility IS NULL;

-- The upload token is a one-shot credential, hashed at rest. A unique
-- index (not a column-level UNIQUE) keeps NULLs plural — many certs have
-- no outstanding request at any given moment, and NULLs must not collide.
CREATE UNIQUE INDEX IF NOT EXISTS certificates_upload_token_hash_idx
  ON public.certificates(upload_token_hash)
  WHERE upload_token_hash IS NOT NULL;

-- A supporting index for the dashboard's "expiring in 30 days" counter
-- and the Paperwork page's "soonest first" sort. Both scope by org_id
-- then order by expires_on, so a composite is the honest shape.
CREATE INDEX IF NOT EXISTS certificates_org_expires_idx
  ON public.certificates(org_id, expires_on);
