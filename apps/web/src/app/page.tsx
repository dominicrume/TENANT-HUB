import Link from "next/link";
import { db, hasDatabaseUrl, findSessionByTokenHash } from "@tenant-hub/db";
import { hashToken } from "@tenant-hub/auth";
import { readSessionToken } from "../lib/session-cookie";
import { PlanCheckoutButton } from "../components/pricing/PlanCheckoutButton";

/**
 * Landing page. Rebuilt on the real design tokens (navy/amber/cream, Sora) —
 * it previously used a generic dark-blue SaaS template (Inter font, Tailwind
 * sky-blue #38bdf8 throughout), which directly violated this project's own
 * "never use generic Tailwind colour names in branded components" rule and
 * looked like a different product from the rest of the app. Client feedback,
 * 2026-09-27. Copy also dropped generic SaaS language ("Enterprise DBMS",
 * "Deploy Premium") for plain words about what the product actually does.
 *
 * Rebuilt again 2026-10 off giant inline-style objects onto Tailwind
 * utilities — client feedback that the mobile view read as "dry": the ghost
 * "Log in" nav link had no border/background at all (unlike every other
 * button on the page), so next to a real filled button it looked like
 * unstyled, broken text rather than an intentional second action. Every
 * interactive element on this page now has a real hover/active state —
 * none did before, which was a quieter version of the same problem.
 *
 * "Already signed in?" check moved off Supabase Auth onto the app's own
 * sessions (DECISIONS D27) — found crashing a deployment with no Supabase
 * configured at all: this ran at request time (this page is force-dynamic,
 * same as everywhere else — see the root layout) and threw before ever
 * reaching the JSX below. A page with no session system configured
 * (!hasDatabaseUrl()) just shows the signed-out state, same as a genuine
 * signed-out visitor — never a crash.
 *
 * No self-serve account creation, anywhere (Rume, 2026-10): /signup,
 * /onboarding and /onboarding/subscription are gone — they ran on dead
 * Supabase Auth code and, worse, would have let anyone on the internet
 * register themselves as a Manager for an existing organisation with no
 * invitation at all once Supabase was ever reconnected. This is bespoke
 * software for named housing associations (Ash Shahada, Reliance), not an
 * open SaaS product — the only way into the system is a manager-issued
 * invite (/api/auth/invite → /invite/[token]), already on the own-session
 * system. Every CTA here goes to /login accordingly.
 */
export default async function LandingPage({
  searchParams,
}: {
  searchParams?: { subscribed?: string; tier?: string };
}) {
  let session: { id: string } | null = null;
  if (hasDatabaseUrl()) {
    const token = readSessionToken();
    if (token) {
      const found = await findSessionByTokenHash(db(), hashToken(token)).catch(() => null);
      if (found) session = { id: found.profileId };
    }
  }

  // Prefer server-created Checkout Sessions via STRIPE_SECRET_KEY (reliable
  // across incognito/logged-out sessions without static buy.stripe.com link
  // drift). Fall back to STRIPE_LINK_* only if STRIPE_SECRET_KEY is absent.
  const hasStripeKey = Boolean(
    process.env.STRIPE_SECRET_KEY?.trim() &&
      process.env.STRIPE_SECRET_KEY.trim() !== "sk_test_dummyKeyForBuild",
  );
  const paymentLinks = {
    starter:      process.env.STRIPE_LINK_STARTER      ?? "",
    professional: process.env.STRIPE_LINK_PROFESSIONAL ?? "",
    enterprise:   process.env.STRIPE_LINK_ENTERPRISE   ?? "",
  };
  const subscribed = searchParams?.subscribed === "1";

  return (
    <main className="min-h-[100dvh] bg-cream text-ink">
      {subscribed && (
        <div role="status" className="border-b border-emerald-200 bg-emerald-50 px-5 py-3 text-center text-sm font-medium text-emerald-900">
          Payment received — thank you. Your subscription is queued for provisioning and your manager invite will be sent shortly.
        </div>
      )}
      <nav className="mx-auto flex max-w-[1100px] items-center justify-between px-5 py-5 sm:px-10">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-[9px] bg-navy text-lg font-extrabold text-amber">M</span>
          <span className="text-lg font-bold text-navy">Matty&apos;s Place</span>
        </Link>
        <Link href={session ? "/dashboard" : "/login"} className={PRIMARY_BTN}>
          {session ? "Open the console" : "Log in"}
        </Link>
      </nav>

      <section className="relative overflow-hidden px-5 pb-14 pt-14 text-center sm:pt-24">
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[520px] w-[820px] -translate-x-1/2 -translate-y-[30%] rounded-full bg-amber/[0.18] blur-[120px]"
        />
        <div className="mx-auto max-w-[680px]">
          {/* 134 — text-amber-deep on bg-amber/[0.15] scored 2.5:1 (WCAG fail);
              text-navy on the same tint reads at 13.6:1. The amber tint still
              carries the brand; the word colour is just legible now. */}
          <span className="inline-block rounded-full bg-amber/[0.15] px-3.5 py-1.5 text-[13px] font-bold text-navy">
            Supported housing, run by an operations console
          </span>
          <h1 className="mx-auto mt-6 max-w-[15ch] text-[clamp(2.1rem,7vw,3.6rem)] font-bold leading-[1.1] tracking-[-0.02em] text-navy [text-wrap:balance]">
            Every morning, it tells you exactly what needs you today.
          </h1>
          <p className="mx-auto mt-5 max-w-[500px] text-[1.05rem] leading-relaxed text-slate [text-wrap:pretty]">
            Housing benefit chased, rent reconciled, certificates watched, repairs triaged. All
            checked every day. You see only the decisions that need a person, and nothing else.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href={session ? "/dashboard" : "/login"} className={`${PRIMARY_BTN} px-7 py-3.5 text-[15px]`}>
              Get started
            </Link>
            <Link href="#pricing" className={`${GHOST_BTN} px-7 py-3.5 text-[15px]`}>
              See pricing
            </Link>
          </div>
        </div>
      </section>

      <section id="pricing" className="px-5 pb-24 pt-4 sm:pb-28">
        <div className="mx-auto max-w-[1000px]">
          <div className="mb-12 text-center">
            <h2 className="text-[1.75rem] font-bold text-navy sm:text-[2rem]">Simple, transparent pricing</h2>
            <p className="mt-2 text-[15px] text-slate">One price per organisation size, no hidden tiers.</p>
          </div>

          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:items-center">
            <PlanCard
              tier="starter"
              name="Starter" price={49} tagline="For a small home just getting started."
              features={["Up to 10 active tenants", "Basic AI intake extraction", "Standard reporting", "Email support"]}
              checkoutEnabled={hasStripeKey || paymentLinks.starter.startsWith("https://")}
            />
            <PlanCard
              tier="professional"
              name="Professional" price={99} tagline="For a growing service with real compliance needs."
              features={["Up to 50 tenants", "Advanced form generation", "API access", "Standard support"]}
              checkoutEnabled={hasStripeKey || paymentLinks.professional.startsWith("https://")}
              featured
            />
            <PlanCard
              tier="enterprise"
              name="Enterprise" price={300} tagline="For an association running several HMOs at scale."
              features={["Unlimited tenants and properties", "Full agent automation", "White-label tenant portal", "Priority support"]}
              checkoutEnabled={hasStripeKey || paymentLinks.enterprise.startsWith("https://")}
            />
          </div>
        </div>
      </section>

      {/* 134 — text-slate-2 on cream was 2.63:1 (WCAG fail at 13px); text-slate hits 5:1. */}
      <footer className="border-t border-line px-5 py-10 text-center text-[13px] text-slate">
        <p>© {new Date().getFullYear()} Matty&apos;s Place.</p>
        <p className="mt-2">
          <Link href="/privacy" className="underline-offset-2 hover:text-slate hover:underline">Privacy</Link>
          <span className="mx-2.5" aria-hidden>·</span>
          <Link href="/terms" className="underline-offset-2 hover:text-slate hover:underline">Terms</Link>
        </p>
      </footer>
    </main>
  );
}

function PlanCard({
  tier,
  name,
  price,
  tagline,
  features,
  checkoutEnabled,
  featured,
}: {
  tier: "starter" | "professional" | "enterprise";
  name: string;
  price: number;
  tagline: string;
  features: string[];
  checkoutEnabled: boolean;
  featured?: boolean;
}) {
  const buttonClass = `mt-auto justify-center text-center ${featured ? PRIMARY_BTN : GHOST_BTN}`;
  return (
    <div
      className={`flex h-full flex-col rounded-2xl bg-surface p-7 transition-shadow duration-200 ${
        featured
          ? "border-2 border-amber shadow-[0_18px_40px_-20px_rgba(16,28,46,.45)] lg:scale-[1.05]"
          : "border border-line shadow-[0_1px_0_rgba(16,28,46,.04)] hover:shadow-[0_10px_24px_-18px_rgba(16,28,46,.25)]"
      }`}
    >
      {/* 134 — text-amber-deep on bg-surface was 3:1; text-navy is 15:1.
          The amber signal stays on the card border, not the micro-label. */}
      <div className="mb-2.5 h-4 text-[11px] font-bold uppercase tracking-[0.05em] text-navy">
        {featured && "Most popular"}
      </div>
      <h3 className="text-[15px] font-bold text-slate">{name}</h3>
      <div className="mb-2.5 mt-1 text-[2.2rem] font-bold text-navy">
        £{price}
        {/* 134 — text-slate-2 on white was 3.11:1; text-slate hits 5.93:1. */}
        <span className="text-sm font-medium text-slate">/mo</span>
      </div>
      <p className="mb-6 text-sm leading-relaxed text-slate">{tagline}</p>
      <ul className="mb-8 flex flex-col gap-2.5">
        {features.map((f) => (
          <li key={f} className="flex items-center gap-2.5 text-sm text-ink">
            <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="#2E9E6B" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
              <path d="M5 13l4 4L19 7" />
            </svg>
            {f}
          </li>
        ))}
      </ul>
      {checkoutEnabled ? (
        <PlanCheckoutButton tier={tier} cta="Get started" className={buttonClass} />
      ) : (
        <Link href="/login" className={buttonClass}>Log in</Link>
      )}
    </div>
  );
}

const PRIMARY_BTN =
  "inline-flex items-center justify-center rounded-[9px] bg-amber px-[18px] py-2.5 text-sm font-bold text-navy transition-all duration-200 hover:bg-amber-deep hover:text-cream active:scale-[0.97]";

const GHOST_BTN =
  "inline-flex items-center justify-center rounded-[9px] border-[1.5px] border-line px-[18px] py-2.5 text-sm font-semibold text-navy transition-all duration-200 hover:border-navy/25 hover:bg-navy/[0.03] active:scale-[0.97]";
