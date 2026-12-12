-- ============================================================
-- 077_file_soft_delete.sql — soft-delete for every file metadata row (166).
--
-- Before this: replacing a signed PDF hard-deleted the old row AND the
-- blob bytes in the same request. One wrong click → the signed Reliance
-- booklet, consent sheets, GSC, EPC gone forever, the audit note still
-- in the hash chain but the file it describes unrecoverable.
--
-- After this: a remove / replace sets deleted_at on the metadata row and
-- LEAVES the blob bytes in place for 90 days. An admin can restore any
-- row that still sits inside the retention window; a lazy sweep (called
-- from the upload handler) hard-deletes rows and bytes once the window
-- closes, so no cron is needed.
--
-- Applied to all four file-metadata tables, same shape on each so the
-- /api/files/trash view can UNION them cheaply:
--   • entity_media         (photos on properties and rooms)
--   • tenant_documents     (the Reliance booklet, consents, ID — the
--                           compliance-critical pile the client worried
--                           about on the 2026-10-14 walkthrough)
--   • property_documents   (EPC, gas, electrical, insurance)
--   • landlord_documents   (ID, proof of ownership, management agreement)
--
-- deleted_by references profiles(id) (Tenant Hub's user table, same FK
-- shape every other audited column already uses — supabase/migrations/001).
-- replaced_by_file_id points at whichever row now occupies the live slot,
-- when the deletion happened as part of a replace.
--
-- Additive and idempotent.
-- ============================================================

-- ── tenant_documents ────────────────────────────────────────────────────
ALTER TABLE public.tenant_documents
  ADD COLUMN IF NOT EXISTS deleted_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by          UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS replaced_by_file_id UUID REFERENCES public.tenant_documents(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_tenant_documents_deleted_at
  ON public.tenant_documents (deleted_at)
  WHERE deleted_at IS NOT NULL;

-- ── property_documents ──────────────────────────────────────────────────
ALTER TABLE public.property_documents
  ADD COLUMN IF NOT EXISTS deleted_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by          UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS replaced_by_file_id UUID REFERENCES public.property_documents(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_property_documents_deleted_at
  ON public.property_documents (deleted_at)
  WHERE deleted_at IS NOT NULL;

-- ── landlord_documents ──────────────────────────────────────────────────
ALTER TABLE public.landlord_documents
  ADD COLUMN IF NOT EXISTS deleted_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by          UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS replaced_by_file_id UUID REFERENCES public.landlord_documents(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_landlord_documents_deleted_at
  ON public.landlord_documents (deleted_at)
  WHERE deleted_at IS NOT NULL;

-- ── entity_media ────────────────────────────────────────────────────────
ALTER TABLE public.entity_media
  ADD COLUMN IF NOT EXISTS deleted_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by          UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS replaced_by_file_id UUID REFERENCES public.entity_media(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_entity_media_deleted_at
  ON public.entity_media (deleted_at)
  WHERE deleted_at IS NOT NULL;

NOTIFY pgrst, 'reload schema';
