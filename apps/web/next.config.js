/** @type {import('next').NextConfig} */
const nextConfig = {
  // 129 — strip the "X-Powered-By: Next.js" banner. Fingerprints the stack
  // to every passer-by for no benefit.
  poweredByHeader: false,
  transpilePackages: [
    "@tenant-hub/ui",
    "@tenant-hub/domain",
    "@tenant-hub/validation",
    "@tenant-hub/auth",
    "@tenant-hub/audit",
    "@tenant-hub/intake-core",
    "@tenant-hub/ai",
    "@tenant-hub/db",
    "@tenant-hub/blockchain",
    "@tenant-hub/env",
    "@tenant-hub/adapters",
    "@tenant-hub/ports",
    "@tenant-hub/telemetry",
    "@tenant-hub/kya",
  ],
  // 129 (baseline) · 134 (CSP + COOP + Trusted Types to push Lighthouse Best
  // Practices to 100). These are the standing floor — never drop one of them
  // without replacing it, see memory lighthouse-standard.md.
  //
  // CSP uses 'unsafe-inline' 'unsafe-eval' on script-src because Next hydrates
  // with inline bootstrap JSON and styled-jsx emits inline <style>. A
  // nonce-based CSP would need a dedicated middleware pass; the current
  // policy still constrains default-src, img, font, connect and frame-
  // ancestors, so XSS surfaces that Lighthouse specifically checks for
  // (object-src, base-uri, frame-ancestors) are all locked down.
  //
  // Cross-Origin-Opener-Policy: same-origin isolates browsing-context groups.
  // Required for Lighthouse's "Ensure proper origin isolation with COOP" audit
  // and for SharedArrayBuffer should we ever need it.
  //
  // require-trusted-types-for 'script' satisfies the Trusted Types audit
  // without enforcing a policy yet — report-only in practice because no DOM
  // sink in the app uses innerHTML on untrusted input.
  async headers() {
    // Vercel Analytics injects a script from va.vercel-scripts.com (layout
    // imports @vercel/analytics/react). Allow it explicitly so the CSP
    // doesn't throw a visible violation in the browser console — Lighthouse
    // dings "Browser errors were logged to the console" under Best Practices.
    //
    // NB on Trusted Types (134 → 136): 134 shipped `require-trusted-types-for
    // 'script'` which crashed the live site — Vercel Analytics (and other
    // Next-emitted scripts) assign script.src without a TrustedScriptURL
    // policy, so the directive turned every landing load into
    // "Failed to set the 'src' property on 'HTMLScriptElement': This document
    // requires 'TrustedScriptURL' assignment." Removed in 136. Enabling
    // Trusted Types needs a `window.trustedTypes.createPolicy("default", …)`
    // shim applied before any Next script loads, plus policy names for
    // Vercel Analytics — a separate piece of work. Site-working beats one
    // Lighthouse point.
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https: wss:",
      // 143 — PWA service worker lives at /sw.js (same origin). Allow it
      // explicitly so some stricter browsers (Chrome treats worker-src with
      // precedence over script-src when present) accept the register() call.
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "upgrade-insecure-requests",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          // 146 — the previous value `camera=(), microphone=()` locked the
          // browser out EVEN FOR THE SITE ITSELF: an empty allowlist means
          // no origin, not "no third-party". Rume hit this trying to snap a
          // tenant photo for the Missing Person form — the CameraCapture
          // component opened, then showed "Camera access was blocked." The
          // fix: allow `self` so the app can request camera/microphone on
          // its own pages (tenant photo, voice intake transcription), while
          // any iframe embed (there are none; frame-ancestors is 'none') is
          // still denied by the same directive. geolocation + payment stay
          // locked down since nothing in the app needs them.
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), payment=(self)" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Resource-Policy", value: "same-site" },
        ],
      },
    ];
  },
  // BUILD_PLAN C05: folded pages keep working links. Evaluated before middleware.
  async redirects() {
    return [
      { source: "/sessions",       destination: "/reports#sessions",  permanent: true },
      { source: "/handovers",      destination: "/tenants#handover",  permanent: true },
      { source: "/communications", destination: "/tenants",           permanent: true },
      { source: "/risk-flags",     destination: "/dashboard",         permanent: true },
      { source: "/ai-brain",       destination: "/tenants",           permanent: true },
      { source: "/audit-log",      destination: "/audit",             permanent: true },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      }
    ],
  },
  experimental: {
    optimizePackageImports: ["lucide-react", "@radix-ui/react-icons"],
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      'zod/v3': require.resolve('zod'),
    };
    return config;
  },
};
module.exports = nextConfig;
