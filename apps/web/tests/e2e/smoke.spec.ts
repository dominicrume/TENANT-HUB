/**
 * Tenant Hub — authenticated smoke suite.
 *
 * Covers the live paths you use every day: sign in → dashboard → open a
 * tenant → start an intake (bailing before the destructive step) → landlord
 * switcher → platform console → tenant-portal rent CTA.
 *
 * READ FIRST — these tests run against a REAL environment. Point E2E_URL at a
 * preview or staging URL whenever you can. If you run against production, know
 * that the intake test deliberately aborts before `commit`, but every other
 * test still performs real reads with your real session.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * Setup
 * ──────────────────────────────────────────────────────────────────────────
 *   pnpm add -D @playwright/test
 *   npx playwright install chromium
 *
 * Environment variables (all required unless noted):
 *   E2E_URL                 e.g. https://app.mattysplace.org.uk
 *   E2E_MANAGER_EMAIL       a manager / admin account
 *   E2E_MANAGER_PASSWORD
 *   E2E_TENANT_EMAIL        a tenant-role account (for the portal test)
 *   E2E_TENANT_PASSWORD
 *   E2E_PLATFORM_OWNER      "1" if the manager above is also in
 *                           PLATFORM_OWNER_EMAILS. Default: unset (skips the
 *                           /platform tests).
 *   E2E_TENANT_ID           optional; UUID of a known tenant to deep-link.
 *                           If unset, the suite clicks the first row of the
 *                           tenants list.
 *   E2E_LANDLORD_A          optional; exact label of a landlord shown in the
 *                           top-bar switcher (e.g. "Reliance Housing").
 *   E2E_LANDLORD_B          optional; a DIFFERENT landlord label, to prove
 *                           the list narrows on switch.
 *
 * Run:
 *   npx playwright test apps/web/tests/e2e/smoke.spec.ts
 *
 * Headed debug:
 *   npx playwright test apps/web/tests/e2e/smoke.spec.ts --headed --project=chromium
 * ──────────────────────────────────────────────────────────────────────────
 */

import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_URL ?? "https://app.mattysplace.org.uk";
const MANAGER_EMAIL = process.env.E2E_MANAGER_EMAIL ?? "";
const MANAGER_PASSWORD = process.env.E2E_MANAGER_PASSWORD ?? "";
const TENANT_EMAIL = process.env.E2E_TENANT_EMAIL ?? "";
const TENANT_PASSWORD = process.env.E2E_TENANT_PASSWORD ?? "";
const IS_PLATFORM_OWNER = process.env.E2E_PLATFORM_OWNER === "1";
const TENANT_ID = process.env.E2E_TENANT_ID ?? "";
const LANDLORD_A = process.env.E2E_LANDLORD_A ?? "";
const LANDLORD_B = process.env.E2E_LANDLORD_B ?? "";

const T_SHORT = 10_000;
const T_LONG = 20_000;

/**
 * Sign in as a given role. Uses the /login form (not /api/auth/login
 * directly, so the redirect-on-success and cookie set-up match a real
 * browser session).
 */
async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });

  // The login page doesn't label the fields with explicit <label for="…">
  // uniformly, so target the inputs by type — robust to copy changes.
  const emailInput = page.locator('input[type="email"]').first();
  const passwordInput = page.locator('input[type="password"]').first();
  await expect(emailInput).toBeVisible({ timeout: T_SHORT });
  await expect(passwordInput).toBeVisible({ timeout: T_SHORT });

  await emailInput.fill(email);
  await passwordInput.fill(password);
  await page.getByRole("button", { name: /sign in|log in/i }).click();

  // After login, middleware routes to /dashboard, /my-home, /jobs, or
  // /choose-workspace depending on the role — wait for the URL to change
  // AWAY from /login.
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: T_LONG,
  });
}

test.describe.configure({ mode: "serial" });

test.describe("Tenant Hub smoke (manager role)", () => {
  test.skip(!MANAGER_EMAIL || !MANAGER_PASSWORD, "E2E_MANAGER_EMAIL / E2E_MANAGER_PASSWORD not set");

  test("login → dashboard loads", async ({ page }) => {
    await signIn(page, MANAGER_EMAIL, MANAGER_PASSWORD);

    // Manager lands on /dashboard or /choose-workspace. Walk through the
    // workspace picker if it shows up.
    if (page.url().includes("/choose-workspace")) {
      await page.getByRole("button", { name: /continue|choose|open/i }).first().click();
      await page.waitForURL((url) => url.pathname.startsWith("/dashboard"), {
        timeout: T_LONG,
      });
    }

    await expect(page).toHaveURL(/\/dashboard/);
    // One of these should be on the manager dashboard — header or primary nav.
    await expect(
      page.getByRole("link", { name: /tenants/i }).first()
    ).toBeVisible({ timeout: T_SHORT });
  });

  test("open an existing tenant → every tab loads without error", async ({ page }) => {
    await signIn(page, MANAGER_EMAIL, MANAGER_PASSWORD);

    if (TENANT_ID) {
      await page.goto(`${BASE}/tenants/${TENANT_ID}`, { waitUntil: "domcontentloaded" });
    } else {
      await page.goto(`${BASE}/tenants`, { waitUntil: "domcontentloaded" });
      // Click the first tenant row link we can find.
      const firstTenantLink = page.locator('a[href^="/tenants/"]').first();
      await expect(firstTenantLink).toBeVisible({ timeout: T_LONG });
      await firstTenantLink.click();
    }

    await page.waitForURL(/\/tenants\/[^/]+/, { timeout: T_LONG });

    // The tenant record uses tabs. Don't hardcode all names — walk every
    // tab ROLE on the page, click it, and assert no error UI appears.
    const tabs = page.getByRole("tab");
    const count = await tabs.count();
    expect(count).toBeGreaterThan(0);

    for (let i = 0; i < count; i++) {
      const tab = tabs.nth(i);
      const label = (await tab.textContent())?.trim() ?? `tab ${i}`;
      await tab.click();
      // The global error boundary renders "Something went wrong" — if it
      // appears, the tab failed.
      await expect(
        page.getByText(/something went wrong|application error|unexpected error/i)
      ).toHaveCount(0, { timeout: T_SHORT });
      // And some content region should be visible.
      await expect(page.locator("main, [role=main], body")).toBeVisible();
      // Attach the tab label to the trace for easier debugging.
      await test.info().attach(`tab-${i}`, { body: label, contentType: "text/plain" });
    }
  });

  test("start an intake → review → Room Number dropdown filters occupied rooms (NO submit)", async ({ page }) => {
    await signIn(page, MANAGER_EMAIL, MANAGER_PASSWORD);

    await page.goto(`${BASE}/intake/new`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/intake\/(new|[0-9a-f-]+)/, { timeout: T_LONG });

    // Walk the first few steps by clicking the primary "Next"/"Continue"
    // button until we hit a page that shows the Room Number dropdown or
    // we hit the Review step. Cap the walk at 10 steps so a regression
    // can't turn this into an infinite loop.
    let roomDropdown = page.getByLabel(/room number/i).first();
    for (let step = 0; step < 10; step++) {
      if (await roomDropdown.isVisible().catch(() => false)) break;
      const next = page.getByRole("button", { name: /next|continue|save and continue/i }).first();
      if (!(await next.isVisible().catch(() => false))) break;
      await next.click();
      await page.waitForLoadState("networkidle", { timeout: T_LONG }).catch(() => undefined);
      roomDropdown = page.getByLabel(/room number/i).first();
    }

    // If we found a Room Number control, assert its options exclude rooms
    // the server considers occupied. Tag convention: an occupied option
    // either carries `data-occupied="true"` or its label contains
    // "(occupied)". Both are checked.
    if (await roomDropdown.isVisible().catch(() => false)) {
      const tag = await roomDropdown.evaluate((el) => el.tagName.toLowerCase());
      if (tag === "select") {
        const occupied = roomDropdown.locator('option[data-occupied="true"], option:has-text("(occupied)")');
        await expect(occupied).toHaveCount(0);
      } else {
        // Combobox / listbox path: open and scan options.
        await roomDropdown.click();
        const options = page.getByRole("option");
        const total = await options.count();
        for (let i = 0; i < total; i++) {
          const text = (await options.nth(i).textContent()) ?? "";
          expect(text.toLowerCase(), `room option "${text}" is flagged occupied`).not.toContain("occupied");
        }
      }
    }

    // DO NOT SUBMIT. This test MUST bail before the destructive step so
    // we never create a real tenant in production.
    await test.info().attach("intake-bailout", {
      body: "Stopped before commit — intended, do not remove this guard.",
      contentType: "text/plain",
    });
  });

  test("top-bar landlord switch narrows every list on dashboard", async ({ page }) => {
    test.skip(!LANDLORD_A || !LANDLORD_B, "E2E_LANDLORD_A / E2E_LANDLORD_B not set");

    await signIn(page, MANAGER_EMAIL, MANAGER_PASSWORD);
    await page.goto(`${BASE}/dashboard`, { waitUntil: "domcontentloaded" });

    // Count how many rows (any `<a href="/tenants/*">` is a good proxy
    // for "this list changed") are visible under landlord A.
    const switcher = page.getByRole("button", { name: /landlord|workspace/i }).first();
    await expect(switcher).toBeVisible({ timeout: T_LONG });

    await switcher.click();
    await page.getByRole("menuitem", { name: new RegExp(LANDLORD_A, "i") }).click();
    await page.waitForLoadState("networkidle", { timeout: T_LONG });
    const countA = await page.locator('a[href^="/tenants/"]').count();

    await switcher.click();
    await page.getByRole("menuitem", { name: new RegExp(LANDLORD_B, "i") }).click();
    await page.waitForLoadState("networkidle", { timeout: T_LONG });
    const countB = await page.locator('a[href^="/tenants/"]').count();

    // Core assertion: the SAME counts across two different landlords are
    // the exact production bug we're guarding against. If they're equal
    // AND non-zero, the landlord scope isn't being applied.
    expect(
      countA === countB && countA > 0,
      `Landlord filter looks broken: ${LANDLORD_A}=${countA}, ${LANDLORD_B}=${countB}`
    ).toBeFalsy();
  });
});

test.describe("Platform Console (owner-only)", () => {
  test.skip(!IS_PLATFORM_OWNER, "E2E_PLATFORM_OWNER != 1");
  test.skip(!MANAGER_EMAIL || !MANAGER_PASSWORD, "manager credentials missing");

  test("/platform shows the Platform Console", async ({ page }) => {
    await signIn(page, MANAGER_EMAIL, MANAGER_PASSWORD);
    await page.goto(`${BASE}/platform`, { waitUntil: "domcontentloaded" });

    // Middleware redirects non-owners to /dashboard — asserting the URL
    // stuck on /platform proves the gate let us in.
    await expect(page).toHaveURL(/\/platform(\/|$)/, { timeout: T_LONG });
    await expect(page.getByText(/platform console|platform overview/i)).toBeVisible({ timeout: T_SHORT });
  });

  test("/platform/subscriptions loads (may be empty)", async ({ page }) => {
    await signIn(page, MANAGER_EMAIL, MANAGER_PASSWORD);
    await page.goto(`${BASE}/platform/subscriptions`, { waitUntil: "domcontentloaded" });

    await expect(page).toHaveURL(/\/platform\/subscriptions/);
    // Either a table of subs or an explicit empty state. Either is fine;
    // what we're guarding against is a 500 or a redirect away.
    await expect(
      page.getByText(/subscriptions|no subscriptions|nothing to show/i).first()
    ).toBeVisible({ timeout: T_LONG });
  });
});

test.describe("Tenant portal (tenant role)", () => {
  test.skip(!TENANT_EMAIL || !TENANT_PASSWORD, "E2E_TENANT_EMAIL / E2E_TENANT_PASSWORD not set");

  test("/my-ledger shows a Pay rent button", async ({ page }) => {
    await signIn(page, TENANT_EMAIL, TENANT_PASSWORD);

    // Middleware routes tenants to /my-home — navigate to the ledger
    // explicitly after.
    await page.goto(`${BASE}/my-ledger`, { waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/my-ledger/, { timeout: T_LONG });
    await expect(page.getByRole("button", { name: /pay rent/i }).first()).toBeVisible({
      timeout: T_LONG,
    });
  });
});
