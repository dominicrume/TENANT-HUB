"use client";

import { useEffect } from "react";

/**
 * 143 — Registers /sw.js the first time any page in the app paints. The SW
 * is the install criterion for Chrome's "Install app" menu; nothing works
 * without this registration call. Mounted in the root layout so every route
 * (dashboard, public landing, intake, tenant portal) triggers it exactly
 * once per session.
 *
 * Fail-silent: a registration failure (unsupported browser, HTTP context in
 * local dev, blocked by a privacy extension) must never surface to the user
 * — install-ability is a nice-to-have, not a blocker. We log to console at
 * dev-only levels so it's visible in local but doesn't noise up prod.
 *
 * Localhost + dev: Chrome accepts localhost as a secure context so the SW
 * registers happily. It just won't show the install prompt there because
 * the site must be revisited across sessions to meet the engagement
 * heuristic. Production (app.mattysplace.org.uk) is where staff see it.
 */
export function PwaSW() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    // Register after the page has had a beat to paint — PWAs don't need the
    // SW on the critical path.
    const idle = (cb: () => void) =>
      "requestIdleCallback" in window
        ? (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(cb)
        : setTimeout(cb, 1);
    idle(() => {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .catch((err) => {
          if (process.env.NODE_ENV !== "production") {
            // eslint-disable-next-line no-console
            console.warn("[PwaSW] service worker did not register:", err);
          }
        });
    });
  }, []);
  return null;
}
