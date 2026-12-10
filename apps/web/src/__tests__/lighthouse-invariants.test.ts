import { describe, it, expect } from "vitest";
import nextConfig from "../../next.config.js";
import robots from "../app/robots";
import sitemap from "../app/sitemap";
import { GET as llmsGET } from "../app/llms.txt/route";
import { GET as catalogGET } from "../app/ai-catalog.json/route";

/**
 * Lighthouse invariants — the floor that must hold so the production score
 * stays at ~100 across Performance / Accessibility / Best Practices / SEO /
 * Agentic Browsing (memory: lighthouse-standard.md, 2026-12-10).
 *
 * This test suite is the CI tripwire: removing the CSP header, breaking
 * robots.txt syntax, dropping llms.txt or any of the shipped headers fails
 * the test here, before it reaches the deployed app.
 */
describe("Lighthouse invariants — Best Practices headers", () => {
  it("next.config.js emits every required security header on /:path*", async () => {
    const config = (nextConfig as { headers?: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> });
    expect(typeof config.headers).toBe("function");
    const groups = await config.headers!();
    const catchAll = groups.find((g) => g.source === "/:path*");
    expect(catchAll).toBeDefined();
    const names = new Set(catchAll!.headers.map((h) => h.key.toLowerCase()));
    for (const required of [
      "content-security-policy",
      "x-frame-options",
      "x-content-type-options",
      "referrer-policy",
      "strict-transport-security",
      "permissions-policy",
      "cross-origin-opener-policy",
    ]) {
      expect(names.has(required), `missing ${required}`).toBe(true);
    }
  });

  it("CSP includes the clauses Lighthouse audits AND stays runnable", async () => {
    const config = nextConfig as { headers?: () => Promise<Array<{ source: string; headers: Array<{ key: string; value: string }> }>> };
    const groups = await config.headers!();
    const csp = groups.find((g) => g.source === "/:path*")!.headers.find((h) => h.key.toLowerCase() === "content-security-policy")!.value;
    // Must be present — these are safe and Lighthouse-audited.
    for (const clause of [
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "upgrade-insecure-requests",
    ]) {
      expect(csp, `CSP missing: ${clause}`).toContain(clause);
    }
    // Must NOT be present — require-trusted-types-for 'script' crashed the
    // live site in 134 (Vercel Analytics + Next hydration both assign
    // script.src without a TrustedScriptURL policy). Enabling it needs a
    // createPolicy("default", …) shim first; until then this stays off.
    // Memory: lighthouse-standard.md.
    expect(csp, "require-trusted-types-for crashes the live site — see 136").not.toContain("require-trusted-types-for");
  });

  it("strips the X-Powered-By fingerprint", () => {
    expect((nextConfig as { poweredByHeader: boolean }).poweredByHeader).toBe(false);
  });
});

describe("Lighthouse invariants — SEO robots", () => {
  it("emits a valid robots.txt with no Allow/Disallow overlap, host and sitemap", () => {
    const r = robots();
    // Rules is an object, not an array — the array form triggered Lighthouse's
    // "robots.txt is not valid" warning, see commit 134.
    expect(Array.isArray(r.rules)).toBe(false);
    const rules = r.rules as { userAgent: string; disallow: string[] };
    expect(rules.userAgent).toBe("*");
    // No explicit Allow list — removes the "Allow before Disallow on
    // overlapping path" validator warning.
    expect("allow" in rules).toBe(false);
    expect(rules.disallow).toContain("/dashboard");
    expect(rules.disallow).toContain("/api");
    expect(typeof r.sitemap).toBe("string");
    expect(typeof r.host).toBe("string");
  });

  it("sitemap lists at least the three public pages", () => {
    const s = sitemap();
    const urls = s.map((e) => e.url);
    expect(urls.some((u) => u.endsWith("/"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/privacy"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/terms"))).toBe(true);
  });
});

describe("Lighthouse invariants — Agentic Browsing files", () => {
  it("/llms.txt serves markdown with the llmstxt.org-shaped top-level H1 + blockquote", async () => {
    const res = await llmsGET();
    expect(res.headers.get("content-type")).toContain("text/markdown");
    const body = await res.text();
    expect(body.startsWith("# ")).toBe(true);
    expect(body).toContain("> ");
  });

  it("/ai-catalog.json serves valid JSON with the Lighthouse-recognised fields", async () => {
    const res = await catalogGET();
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = JSON.parse(await res.text());
    for (const field of ["name", "description", "url", "resources", "contact", "license"]) {
      expect(body[field], `catalog missing ${field}`).toBeDefined();
    }
    expect(Array.isArray(body.resources)).toBe(true);
    expect(body.resources.length).toBeGreaterThan(0);
  });
});
