import { NextResponse } from "next/server";
import { db, hasDatabaseUrl, workerHeartbeatAge } from "@tenant-hub/db";
import { practiceMode } from "@tenant-hub/adapters";

export const dynamic = "force-dynamic";

/**
 * GET /api/health — is the database reachable, is the worker alive, what is
 * still in practice mode. `worker: "stale"` means no agent has heartbeated for
 * two minutes; the topbar pill turns amber. Never cached.
 *
 * 110 / M7 — the Supabase legacy path is gone. If DATABASE_URL isn't set the
 * route reports status: degraded rather than falling back to a Supabase
 * client; we're off Supabase entirely on Railway.
 */
export async function GET() {
  const ts = new Date().toISOString();
  const practice = practiceMode();
  if (!hasDatabaseUrl()) {
    return NextResponse.json(
      { status: "degraded", db: "unconfigured", worker: "unknown", agents: 0, workerHeartbeatAgeSeconds: null, practice, error: "DATABASE_URL not set", ts },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    const { ageSeconds, agents } = await workerHeartbeatAge(db());
    const worker = ageSeconds === null ? "unknown" : ageSeconds < 120 ? "ok" : "stale";
    return NextResponse.json({ status: "ok", db: "ok", worker, agents, workerHeartbeatAgeSeconds: ageSeconds, practice, ts }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ status: "degraded", db: "down", worker: "unknown", agents: 0, workerHeartbeatAgeSeconds: null, practice, error: message, ts }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
