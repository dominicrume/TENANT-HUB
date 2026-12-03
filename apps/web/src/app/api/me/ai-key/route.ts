import { NextResponse } from "next/server";
import { withRouteHandler } from "../../../../lib/api-handler";
import { clearUserAiKey, probeAiKey, readUserAiKey, writeUserAiKey, type AiProvider } from "../../../../lib/user-ai-key";

export const dynamic = "force-dynamic";

/**
 * /api/me/ai-key — per-user AI provider + API key (C53, 113).
 * All three verbs are self-only: the signed-in profile is the only one that
 * can read its own summary, set a key, or clear it. No platform-owner
 * override here — if a key needs clearing on someone else's behalf, do it
 * via the platform console (future).
 *
 * GET    → { provider, suffix, createdAt, updatedAt } or null
 * POST   → { ok: true } after writing (body: { provider, apiKey, probe? })
 * DELETE → { ok: true } after clearing
 */

const VALID_PROVIDERS = new Set<AiProvider>(["openai", "anthropic", "gemini"]);

export const GET = withRouteHandler({ resource: "sessions", action: "read" }, async (_req, _ctx, auth) => {
  const key = await readUserAiKey(auth.actor.user_id);
  return NextResponse.json(key, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withRouteHandler({ resource: "sessions", action: "update", rateLimit: true }, async (req, _ctx, auth) => {
  const body = (await req.json().catch(() => null)) as { provider?: string; apiKey?: string; probe?: boolean } | null;
  const provider = body?.provider as AiProvider | undefined;
  const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  if (!provider || !VALID_PROVIDERS.has(provider)) {
    return NextResponse.json({ error: "Pick a provider: openai, anthropic, or gemini." }, { status: 422 });
  }
  if (!apiKey) return NextResponse.json({ error: "API key is required." }, { status: 422 });

  // Optional pre-save probe — fails fast with a readable error rather than
  // letting the user save a dead key and only discover it on the next AI call.
  if (body?.probe) {
    const probe = await probeAiKey(provider, apiKey);
    if (!probe.ok) {
      return NextResponse.json({ error: `Key refused by ${provider}: ${probe.error}` }, { status: 422 });
    }
  }

  try {
    await writeUserAiKey(auth.actor.user_id, provider, apiKey);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save key." }, { status: 500 });
  }
});

export const DELETE = withRouteHandler({ resource: "sessions", action: "update" }, async (_req, _ctx, auth) => {
  await clearUserAiKey(auth.actor.user_id);
  return NextResponse.json({ ok: true });
});
