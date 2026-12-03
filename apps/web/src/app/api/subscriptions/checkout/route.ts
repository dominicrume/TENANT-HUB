import { NextResponse } from "next/server";
import { stripe } from "../../../../lib/stripe";
import { toSafeErrorMessage } from "../../../../lib/safe-error";
import { authRateLimit } from "../../../../lib/rate-limit";

export const dynamic = "force-dynamic";

type PlanTier = "starter" | "professional" | "enterprise";

interface PlanConfig {
  name: string;
  unitAmountPence: number;
  priceId: string | undefined;
  legacyLink: string | undefined;
}

function getPlanConfig(tier: PlanTier): PlanConfig {
  switch (tier) {
    case "starter":
      return {
        name: "Matty's Place — Starter",
        unitAmountPence: 4900,
        priceId: process.env.STRIPE_PRICE_STARTER,
        legacyLink: process.env.STRIPE_LINK_STARTER,
      };
    case "professional":
      return {
        name: "Matty's Place — Professional",
        unitAmountPence: 9900,
        priceId: process.env.STRIPE_PRICE_PROFESSIONAL,
        legacyLink: process.env.STRIPE_LINK_PROFESSIONAL,
      };
    case "enterprise":
      return {
        name: "Matty's Place — Enterprise",
        unitAmountPence: 30000,
        priceId: process.env.STRIPE_PRICE_ENTERPRISE,
        legacyLink: process.env.STRIPE_LINK_ENTERPRISE,
      };
  }
}

/**
 * POST /api/subscriptions/checkout — public endpoint for landing-page pricing
 * cards. Creates a fresh Stripe Checkout Session (`mode: "subscription"`) on
 * demand rather than relying on static `buy.stripe.com` Payment Links, which
 * return S3 AccessDenied XML if deactivated, malformed, or mismatched across
 * test/live modes.
 *
 * No session cookie is required because prospective customers in incognito or
 * logged-out browsers start here before an organisation exists.
 */
export async function POST(req: Request) {
  // 109 / F2 — stricter CSRF than isSameOriginPost: that helper passes when
  // Origin is missing (relying on SameSite cookie), which doesn't apply to a
  // public unauthed route. A bot without an Origin header could otherwise
  // mint billable Stripe Checkout Sessions.
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) return NextResponse.json({ error: "Refused" }, { status: 403 });
  try {
    if (new URL(origin).host !== host) return NextResponse.json({ error: "Refused" }, { status: 403 });
  } catch {
    return NextResponse.json({ error: "Refused" }, { status: 403 });
  }

  // Per-IP rate limit: a public billable endpoint needs one. Reuse the
  // tighter auth bucket (10/min) since this is in the same cost class.
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const rl = await authRateLimit.limit(`subcheckout:${ip}`);
  if (!rl.success) return NextResponse.json({ error: "Too many checkout attempts. Try again in a minute." }, { status: 429 });

  const body = (await req.json().catch(() => null)) as { tier?: string } | null;
  const tier = body?.tier;
  if (tier !== "starter" && tier !== "professional" && tier !== "enterprise") {
    return NextResponse.json({ error: "Invalid subscription tier." }, { status: 422 });
  }

  const plan = getPlanConfig(tier);
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();

  if (!secretKey || secretKey === "sk_test_dummyKeyForBuild") {
    if (plan.legacyLink && plan.legacyLink.startsWith("https://")) {
      return NextResponse.json({ url: plan.legacyLink });
    }
    return NextResponse.json(
      { error: "Online checkout is not configured on this environment yet. Please contact support." },
      { status: 503 },
    );
  }

  try {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    const proto = req.headers.get("x-forwarded-proto") ?? "https";
    const origin = host ? `${proto}://${host}` : (req.headers.get("origin") ?? "");
    if (!origin) {
      return NextResponse.json({ error: "Could not determine application origin." }, { status: 400 });
    }

    const priceId = plan.priceId?.trim();
    const lineItem =
      priceId && priceId.startsWith("price_")
        ? { price: priceId, quantity: 1 }
        : {
            price_data: {
              currency: "gbp",
              product_data: { name: plan.name },
              unit_amount: plan.unitAmountPence,
              recurring: { interval: "month" as const },
            },
            quantity: 1,
          };

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [lineItem],
      allow_promotion_codes: true,
      metadata: { tier },
      subscription_data: {
        metadata: { tier },
      },
      success_url: `${origin}/?subscribed=1&tier=${tier}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/#pricing`,
    });

    if (!session.url) {
      return NextResponse.json({ error: "Stripe did not return a checkout URL." }, { status: 502 });
    }

    return NextResponse.json({ url: session.url });
  } catch (err) {
    console.error("[subscriptions/checkout]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}
