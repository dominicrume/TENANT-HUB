# CLAUDE.md — Tenant Hub
> Read this file first on every session. It is the AI agent's permanent briefing.

## Product
**Tenant Hub** — Enterprise SaaS rebuild of Matty's Place.
HMO tenant management for Ash Shahada Housing Association Ltd / Matty's Place / Reliance Housing.
Client: General Matlub. Built by: Rume Dominic Uririe, MCKI Solutions Ltd, Birmingham.

## The Problem This Solves
The previous prototype had four production failures:
1. Silent 401s — saves appeared to work but did nothing
2. Tenant list vanished after a save (two different queries diverged)
3. AI reached Supabase with service-role key, bypassing RLS
4. Blockchain hash blocked the HTTP request path (sync call)

Every architectural decision in this codebase exists to prevent these four failures by construction.

## Tech Stack
- pnpm workspaces + Turborepo monorepo
- Next.js 14.2 App Router, React 18, TypeScript strict
- Zod — single source of truth for ALL types
- Supabase Auth (JWT) + Postgres + RLS
- Tailwind + design tokens (see packages/ui/src/tokens.ts)
- XState v5 for intake pipeline state machine
- Vitest for all tests

## Design Tokens (NEVER use Tailwind blue-*/red-* in branded components)
- Navy:   #0F1C2E  (sidebar, headers, primary buttons)
- Amber:  #E8A84C  (CTAs, active states, accent)
- Cream:  #F8F4EF  (main canvas background)
- Surface:#FFFFFF  (card backgrounds)
- Fonts:  Sora (UI) + JetBrains Mono (data/timestamps/hashes)

## Package Topology (one-directional, lint-enforced)
```
apps/web          ← Next.js UI + API routes
apps/worker       ← async stamp drainer + AI batch

packages/env          ← ONLY reader of process.env
packages/validation   ← Zod canonical schemas (NINO, phone, money...)
packages/audit        ← SHA-256 hash chain (NO infra imports)
packages/domain       ← Tenant aggregate + ProjectionRegistry
packages/intake-core  ← XState machine (NO react/next/supabase)
packages/ai           ← OCR/notes/mappings (DB via injected port ONLY)
packages/ui           ← design system (PRESENTATIONAL ONLY)
packages/auth         ← RBAC matrix + Supabase guards
packages/db           ← THE ONLY package that writes to DB
packages/blockchain   ← async Polygon stamp (transactional outbox)
```

## Dependency Rules (enforced by ESLint — violations = build failure)
- `ui` NEVER imports domain/ai/db/blockchain/auth
- `ai` NEVER imports ui/blockchain/next/@supabase directly
- `audit/validation/env` import NO infrastructure
- EVERY DB write goes through `packages/db`
- `service-role` client is un-importable outside `packages/db`

## 8 Hardening Rules (see docs/HARDENING.md for full spec)
H1. Every table written has audit coverage — CI-enforced
H2. AI never reaches DB without RLS — service-role client locked to packages/db
H3. Projections are derive-only — no partial fan-out
H4. Tenant signature bound to canonical hash
H5. Intake drafts in DB, never browser storage
H6. Blockchain stamp is ASYNC — never on request path
H7. One runtime, one data path — no demo-mode divergence
H8. Resilient UI — background refreshes never blank a populated list

## Five User Roles
(Source of truth: `USER_ROLES` in apps/web/src/lib/user-admin.ts.)
- Admin:          Owner of an organisation; only admin can add/re-role/remove users.
- Manager:        Operates the organisation; adds tenants, reviews documents, etc. (General Matlub / Ahsan Rehman.) Managers lose user-admin once an admin exists.
- SupportWorker:  Assigned tenants only.
- Contractor:     External party (e.g. maintenance). Scoped reads on the work assigned to them.
- Tenant:         Read own record + sign only.

## Key Files to Read for Context
- context.md                   — current-state snapshot: what's live where, what's broken, what's needed next. Read this too, every session — it changes faster than this file does.
- docs/BUILD_PLAN.md           — THE ordered build plan (C01–C44, plus the parallel M8 track C45–C53). Continue from the first unticked commit.
- docs/PROPERTIES_REFINEMENT.md — the client's live walkthrough brief (2026-09-30): Homes→Properties, landlords, per-landlord filtering, documents, room status. Parallel to the main plan, not blocked by it.
- docs/ESTATE_OPS_INTEGRATION_PROMPT.md — what we are folding in from Estate Ops and why
- docs/PLATFORM_CONSOLIDATION.md — the move from Supabase + Vercel to Railway, by strangling
- docs/architecture.md      — dependency graph + principles
- docs/HARDENING.md         — H1-H8 as enforceable checklist
- packages/validation/src/  — canonical Zod schemas (start here for any form work)
- packages/domain/src/      — Tenant aggregate (start here for any data mutation)
- supabase/migrations/      — DB schema (ground truth for all table shapes)

## Never Do
- Never hardcode tenant data
- Never write to DB outside packages/db
- Never call supabase with service-role key outside packages/db
- Never await blockchain stamp on the HTTP request path
- Never use generic Tailwind colour names in branded components
- Never hand-type a type that could be z.infer<typeof SomeSchema>
- Never store intake machine state in localStorage or sessionStorage
- Never drop the Lighthouse floor — see below

## The Lighthouse Floor (never drop)
app.mattysplace.org.uk holds ~100 across Performance / Accessibility / Best
Practices / SEO / Agentic Browsing. This is the public face of the product;
it never slides. Enforcement:
- `apps/web/src/__tests__/lighthouse-invariants.test.ts` asserts the 7
  invariants that produce the score (security headers present, CSP includes
  the clauses Lighthouse audits, robots syntax valid, sitemap complete,
  llms.txt + ai-catalog.json shape correct).
- `.github/workflows/ci.yml` runs that test as its own named step
  "Lighthouse standard (locked)" on every push + PR.
- When you touch `apps/web/next.config.js`, `apps/web/src/app/robots.ts`,
  `apps/web/src/app/sitemap.ts`, `apps/web/src/app/page.tsx`,
  `apps/web/src/app/llms.txt/*`, `apps/web/src/app/ai-catalog.json/*`,
  `apps/web/src/app/layout.tsx` or `apps/web/src/app/globals.css`, re-run
  the invariants test and, after deploy, re-run Lighthouse in incognito.
- CSP currently uses `'unsafe-inline' 'unsafe-eval'` for script-src because
  Next hydration requires it. A nonce-based CSP is the next rung — do not
  weaken the existing one when you do it.
- `require-trusted-types-for 'script'` is deliberately OFF. 134 shipped it
  and the live site crashed on load ("Failed to set the 'src' property on
  'HTMLScriptElement': This document requires 'TrustedScriptURL'
  assignment") — Vercel Analytics and Next both assign script.src without
  a policy. Enabling it needs a `window.trustedTypes.createPolicy("default",
  …)` shim placed before any Next script runs, plus named policies for
  every third-party script. Site-working outranks the Lighthouse point;
  the invariants test asserts the directive stays OUT.
