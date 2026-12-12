-- Migration: 078_signed_doc_hash_chain.sql
-- PURPOSE: H4 — bind every subsequently-uploaded SIGNED document (support
-- agreement, tenancy, licences, extra consents) to the previous link in a
-- per-tenant chain, starting from tenant_signature_hash.
--
-- Before 078, only the canonical intake record was bound to a hash. A signed
-- PDF uploaded AFTER intake was floating — swap the bytes on disk and nobody
-- would know. This table makes tamper-detection explicit:
--   chain_hash = SHA256(prev_hash || content_sha256)
-- with the first link's prev_hash = tenants.tenant_signature_hash.

CREATE TABLE IF NOT EXISTS document_hash_chain (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- The metadata row id (tenant_documents.id / landlord_documents.id, etc).
  -- We don't FK it to a single table on purpose — the chain spans whichever
  -- table the file row lives in. file_kind names it.
  file_id          uuid NOT NULL,
  file_kind        text NOT NULL,            -- e.g. 'support_agreement', 'tenancy_agreement', 'excluded_licence', 'consent'
  content_sha256   text NOT NULL,            -- hash of the file bytes
  prev_hash        text NOT NULL,            -- the previous link; first link = tenant_signature_hash
  chain_hash       text NOT NULL,            -- SHA256(prev_hash || content_sha256)
  sequence         integer NOT NULL,         -- 1, 2, 3 … per tenant
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid REFERENCES profiles(id),
  UNIQUE (tenant_id, sequence)
);

CREATE INDEX IF NOT EXISTS idx_dhc_tenant_seq ON document_hash_chain(tenant_id, sequence DESC);
CREATE INDEX IF NOT EXISTS idx_dhc_file_id    ON document_hash_chain(file_id);

-- Append-only, like audit_logs: a link can be inserted but never rewritten.
-- Uses the deny_update_delete() function created in migration 023.
DROP TRIGGER IF EXISTS trg_dhc_append_only ON document_hash_chain;
CREATE TRIGGER trg_dhc_append_only
BEFORE UPDATE OR DELETE ON document_hash_chain
FOR EACH ROW EXECUTE FUNCTION deny_update_delete();

-- RLS: a row is visible only to users of the tenant's org. Mirrors the
-- pattern used by other tenant-scoped tables.
ALTER TABLE document_hash_chain ENABLE ROW LEVEL SECURITY;

-- Members of the tenant's org can SELECT; service-role / writer path uses BYPASS.
DROP POLICY IF EXISTS dhc_select_same_org ON document_hash_chain;
CREATE POLICY dhc_select_same_org ON document_hash_chain FOR SELECT
USING (
  tenant_id IN (
    SELECT t.id FROM tenants t
    JOIN profiles p ON p.org_id = t.org_id
    WHERE p.id = auth.uid()
  )
);

COMMENT ON TABLE document_hash_chain IS
  'H4: per-tenant hash chain binding every signed post-intake document to the previous link, starting from tenant_signature_hash. Append-only. SHA256(prev_hash || content_sha256).';
