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
  // 129 — baseline security headers on every response. CSP stays out for now
  // (Next's inline scripts make a report-only pass worth its own commit); the
  // low-risk fundamentals land here. HSTS preload is turned on because the
  // app is only served over https on Railway.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(self)" },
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
