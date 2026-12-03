/**
 * API auth helper — resolves the authenticated actor for route handlers.
 * Own-session (BUILD_PLAN C31/D27), not Supabase Auth: the th_session cookie
 * is the only source of truth for "who is this", via the same
 * findSessionByTokenHash() path middleware and /api/auth/verify already use.
 * Routes treat a null return as 401 (never silent).
 *
 * 110 / M7 — the `.supabase` field is gone from ApiAuth. We're on Railway
 * Postgres end-to-end; every read and write runs through packages/db's pg
 * driver, which the lint + architecture test already enforce. Routes that
 * previously destructured `auth.supabase` have been migrated to pg.
 */
import { db, hasDatabaseUrl, findSessionByTokenHash } from "@tenant-hub/db";
import { hashToken, type UserRole } from "@tenant-hub/auth";
import { readSessionToken } from "./session-cookie";

export interface Actor {
  user_id: string;
  user_name: string;
  user_role: UserRole;
  brand: string;
  org_id?: string;
  email?: string;
  /**
   * The landlord this session has scoped itself to (user_sessions.active_landlord_id, migration 054).
   * null/undefined = "All landlords" mode: the user sees everything in their org, unfiltered.
   * When set, EVERY data route must restrict rows to this landlord's portfolio — via
   * apps/web/src/lib/landlord-scope.ts (the single source for the WHERE fragments). Found live
   * 2026-10-27 by Rume: the picker was writing this to the session but no route read it, so
   * switching between OKE_DOM and other landlords left every list unchanged — the switcher was cosmetic.
   */
  landlord_id?: string | null;
  landlord_name?: string | null;
}

export interface ApiAuth {
  actor: Actor;
}

export async function getApiAuth(): Promise<ApiAuth | null> {
  if (!hasDatabaseUrl()) return null;

  const token = readSessionToken();
  if (!token) return null;

  const session = await findSessionByTokenHash(db(), hashToken(token)).catch(() => null);
  if (!session) return null;

  return {
    actor: {
      user_id: session.profileId,
      user_name: session.fullName || session.email,
      user_role: session.role as UserRole,
      brand: session.brand,
      org_id: session.orgId ?? undefined,
      email: session.email ?? undefined,
      landlord_id: session.landlordId ?? null,
      landlord_name: session.landlordName ?? null,
    },
  };
}

/**
 * Best-effort previous audit hash for a record, to chain the audit log.
 * 110 / M7 — previously took a Supabase client for shape-compatibility with
 * old callers; now just reads via packages/db directly.
 */
export async function latestAuditHash(recordId: string): Promise<string | undefined> {
  const r = await db().query<{ blockchain_hash: string }>(
    "SELECT blockchain_hash FROM audit_logs WHERE record_id = $1 ORDER BY created_at DESC LIMIT 1",
    [recordId]);
  return r.rows[0]?.blockchain_hash;
}
