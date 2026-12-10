/**
 * 143 — Minimal service worker. Its sole purpose today is to satisfy
 * Chrome's "installable PWA" criterion: a SW with a fetch handler registered
 * on the page. Rume, 2026-12-10, wants the three-dots → Install app menu to
 * appear on app.mattysplace.org.uk so staff can launch it as a standalone
 * app instead of a Chrome tab.
 *
 * On purpose this worker is pass-through: fetch() handlers that do nothing
 * but go to the network. We deliberately avoid Workbox / precaching /
 * offline-first for now — Tenant Hub is auth-gated and reads live data on
 * every screen, so stale caches would cause confusion (showing yesterday's
 * tenant list after a sign-up change is exactly the H8 class the project
 * exists to prevent).
 *
 * If offline support becomes a real requirement — "support workers on
 * patchy signal need to log a session even when 4G drops" — the plan is to
 * replace this with a per-route strategy (background-sync POST /api/sessions,
 * SW-native cache for the tenant page shell + GET /api/tenants/[id]). Not
 * today.
 *
 * Install/activate kept lean: skipWaiting + clients.claim means a new deploy
 * takes effect on the first navigation, not the second — staff don't get
 * stuck on yesterday's bundle because they already had the tab open.
 */

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  // Network-first, pass-through. The handler itself is the install
  // criterion — Chrome checks that one is registered. We never intercept.
  if (event.request.method !== "GET") return;
  event.respondWith(fetch(event.request));
});
