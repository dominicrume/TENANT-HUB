/**
 * Per-user AI key helpers (BUILD_PLAN C53, commit 113). The storage and
 * crypto shape live here so the API route is a thin handler and the future
 * wire-into-complete() lives in packages/ai without having to know anything
 * about the vault layout.
 */
import { db } from "@tenant-hub/db";
import { seal, unseal, vaultOpen } from "./vault";

export type AiProvider = "openai" | "anthropic" | "gemini";

export interface UserAiKeySummary {
  provider: AiProvider;
  suffix: string;       // last 4 chars of the key, clear-text, for UI
  createdAt: string;
  updatedAt: string;
}

export interface UserAiKeyMaterial {
  provider: AiProvider;
  apiKey: string;
}

/** What the settings UI sees. Never contains the raw key. */
export async function readUserAiKey(profileId: string): Promise<UserAiKeySummary | null> {
  const r = await db().query<{
    provider: AiProvider;
    key_suffix: string;
    created_at: string;
    updated_at: string;
  }>(
    "SELECT provider, key_suffix, created_at, updated_at FROM user_ai_keys WHERE profile_id = $1",
    [profileId],
  );
  const row = r.rows[0];
  if (!row) return null;
  return { provider: row.provider, suffix: row.key_suffix, createdAt: row.created_at, updatedAt: row.updated_at };
}

/**
 * 130: the shape packages/ai complete() consumes via its optional `userKey`
 * option. Maps user-facing "anthropic" → router's "claude" so routes don't
 * have to know about the mismatch.
 */
export type CompleteUserKey = { provider: "openai" | "claude" | "gemini"; apiKey: string };

export function toCompleteUserKey(material: UserAiKeyMaterial): CompleteUserKey {
  const provider = material.provider === "anthropic" ? "claude" : material.provider;
  return { provider, apiKey: material.apiKey };
}

/** For complete() when it starts reading per-user keys. Returns null if
 *  the user hasn't set one or the vault is closed. Never logged. */
export async function materialiseUserAiKey(profileId: string): Promise<UserAiKeyMaterial | null> {
  if (!vaultOpen()) return null;
  const r = await db().query<{
    provider: AiProvider;
    key_ciphertext: string;
    key_iv: string;
    key_tag: string;
  }>(
    "SELECT provider, key_ciphertext, key_iv, key_tag FROM user_ai_keys WHERE profile_id = $1",
    [profileId],
  );
  const row = r.rows[0];
  if (!row) return null;
  try {
    const apiKey = unseal({ ciphertext: row.key_ciphertext, iv: row.key_iv, tag: row.key_tag });
    return { provider: row.provider, apiKey };
  } catch {
    // Vault key rotated without re-encryption. Treat the row as unreadable,
    // not as an error that fails every AI request.
    return null;
  }
}

/** Set / replace this user's key. */
export async function writeUserAiKey(profileId: string, provider: AiProvider, apiKey: string): Promise<void> {
  if (!vaultOpen()) throw new Error("Credential vault is closed on this environment.");
  if (!apiKey || apiKey.length < 10) throw new Error("That key looks too short to be real.");
  const sealed = seal(apiKey);
  const suffix = apiKey.slice(-4);
  await db().query(
    `INSERT INTO user_ai_keys (profile_id, provider, key_ciphertext, key_iv, key_tag, key_suffix, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (profile_id) DO UPDATE SET
       provider      = EXCLUDED.provider,
       key_ciphertext = EXCLUDED.key_ciphertext,
       key_iv         = EXCLUDED.key_iv,
       key_tag        = EXCLUDED.key_tag,
       key_suffix    = EXCLUDED.key_suffix,
       updated_at    = now()`,
    [profileId, provider, sealed.ciphertext, sealed.iv, sealed.tag, suffix],
  );
}

/** Remove this user's key — they fall back to platform defaults. */
export async function clearUserAiKey(profileId: string): Promise<void> {
  await db().query("DELETE FROM user_ai_keys WHERE profile_id = $1", [profileId]);
}

/** Minimal "does this key authenticate" probe, called from the settings UI
 *  after a user pastes one in. Never surfaces the key in the response. */
export async function probeAiKey(provider: AiProvider, apiKey: string): Promise<{ ok: boolean; error?: string }> {
  try {
    if (provider === "openai") {
      const r = await fetch("https://api.openai.com/v1/models", {
        headers: { authorization: `Bearer ${apiKey}` },
      });
      if (!r.ok) return { ok: false, error: `OpenAI: ${r.status}` };
      return { ok: true };
    }
    if (provider === "anthropic") {
      // /v1/models requires auth; a 200 proves the key works.
      const r = await fetch("https://api.anthropic.com/v1/models", {
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      });
      if (!r.ok) return { ok: false, error: `Anthropic: ${r.status}` };
      return { ok: true };
    }
    if (provider === "gemini") {
      // The API-key-in-querystring probe is the cheapest.
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
      if (!r.ok) return { ok: false, error: `Gemini: ${r.status}` };
      return { ok: true };
    }
    return { ok: false, error: "Unknown provider" };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error" };
  }
}
