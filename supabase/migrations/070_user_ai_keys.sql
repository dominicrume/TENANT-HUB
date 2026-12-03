-- 070: per-user AI provider + API key (BUILD_PLAN C53, commit 113). Matloob
-- asked on 2026-09-30 / 10-14 for the ability to pick a provider (Claude /
-- OpenAI / Gemini) and bring their own key, so each landlord's AI spend lands
-- on their own account and keys can be rotated per user without touching the
-- platform defaults. The key is encrypted at rest under CREDENTIAL_VAULT_KEY
-- (same AES-256-GCM pattern as issued_credentials, migration 067), so the
-- database alone never reveals a working key.
--
-- One row per profile. Deleting the profile cascades. A profile with no row
-- here falls through to the platform default (process.env.<PROVIDER>_API_KEY),
-- so this stays opt-in and the existing flow for everyone who hasn't set a key
-- keeps working unchanged.

CREATE TABLE IF NOT EXISTS public.user_ai_keys (
  profile_id    UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  provider      TEXT NOT NULL CHECK (provider IN ('openai','anthropic','gemini')),
  -- Sealed ciphertext fields — no plaintext ever lands in the DB.
  key_ciphertext TEXT NOT NULL,
  key_iv         TEXT NOT NULL,
  key_tag        TEXT NOT NULL,
  -- Last two chars of the key, kept in the clear so the UI can show
  -- "ends in …a9f3" to prove "the key I set is the one on file" without
  -- round-tripping the vault.
  key_suffix    TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
