import type { MetadataRoute } from "next";

/**
 * 143 — PWA manifest. Rume, 2026-12-10: "ensure Chrome → three dots → Add to
 * Home screen / Install app → launches as standalone" is possible on this
 * app. Three things have to be true for Chrome to show "Install app":
 *   1. HTTPS (Railway has us covered);
 *   2. this manifest served with name + start_url + display:standalone + icons
 *      of ≥192px + ≥512px with maskable purpose;
 *   3. a service worker registered with a fetch handler (public/sw.js,
 *      registered by components/PwaSW.tsx in the root layout).
 *
 * Icons use the app's single icon.svg at sizes="any" (Chrome 93+, Safari 17+
 * accept SVG for all sizes), plus a 512×512 maskable SVG for Android's
 * adaptive-icon mask. The theme + background colours come straight from the
 * design-token spec in CLAUDE.md (navy canvas-chrome, cream page background).
 *
 * start_url intentionally lands on /dashboard — the staff console is what
 * installable users are installing this for. Authenticated redirect to /login
 * handles the signed-out case the same as any other dashboard hit.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name:         "Matty's Place — Tenant Hub",
    short_name:   "Matty's Place",
    description:
      "Housing benefit chased, rent reconciled, certificates watched, repairs triaged. Checked every day, so you only see the decisions that need a person.",
    start_url:        "/dashboard",
    scope:            "/",
    display:          "standalone",
    orientation:      "portrait-primary",
    background_color: "#F8F4EF",
    theme_color:      "#0F1C2E",
    categories:       ["business", "productivity"],
    lang:             "en-GB",
    icons: [
      { src: "/icon-192.png", type: "image/png", sizes: "192x192", purpose: "any" },
      { src: "/icon-512.png", type: "image/png", sizes: "512x512", purpose: "any" },
      { src: "/icon-maskable-512.png", type: "image/png", sizes: "512x512", purpose: "maskable" },
      // Vector fallback for modern desktop Chrome / Safari
      { src: "/icon.svg", type: "image/svg+xml", sizes: "any", purpose: "any" },
      { src: "/icon-maskable.svg", type: "image/svg+xml", sizes: "512x512", purpose: "maskable" },
    ],
  };
}
