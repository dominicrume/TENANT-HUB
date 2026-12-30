"use client";

import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "th_pwa_install_dismissed";

/**
 * 143 — Registers /sw.js the first time any page in the app paints, and
 * surfaces a clean one-tap "Install app" prompt on Android/Chrome when
 * `beforeinstallprompt` fires (so field staff don't have to hunt in Chrome's
 * three-dots menu).
 */
export function PwaSW() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if ("serviceWorker" in navigator) {
      const idle = (cb: () => void) =>
        "requestIdleCallback" in window
          ? (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(cb)
          : setTimeout(cb, 1);
      idle(() => {
        navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err) => {
          if (process.env.NODE_ENV !== "production") {
            // eslint-disable-next-line no-console
            console.warn("[PwaSW] service worker did not register:", err);
          }
        });
      });
    }

    const alreadyStandalone =
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (alreadyStandalone) return;

    try {
      if (window.localStorage.getItem(DISMISS_KEY) === "1") return;
    } catch {
      // ignore storage restrictions
    }
    setDismissed(false);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstall);
  }, []);

  if (!deferred || dismissed) return null;

  async function install() {
    if (!deferred) return;
    await deferred.prompt();
    const choice = await deferred.userChoice.catch(() => ({ outcome: "dismissed" as const }));
    if (choice.outcome === "accepted") {
      setDeferred(null);
    }
  }

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // ignore
    }
  }

  return (
    <div
      role="region"
      aria-label="Install application"
      style={{
        position: "fixed",
        right: 16,
        bottom: 76,
        zIndex: 60,
        background: "var(--navy)",
        color: "#fff",
        border: "1px solid rgba(232,168,76,.4)",
        borderRadius: 12,
        padding: "10px 14px",
        display: "flex",
        alignItems: "center",
        gap: 10,
        boxShadow: "0 12px 30px rgba(15,28,46,.35)",
        maxWidth: "calc(100vw - 32px)",
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 28,
          height: 28,
          borderRadius: 7,
          background: "var(--amber)",
          color: "var(--navy)",
          display: "grid",
          placeItems: "center",
          fontWeight: 800,
          fontSize: 14,
          flex: "none",
        }}
      >
        M
      </span>
      <div style={{ fontSize: 12.5, lineHeight: 1.3 }}>
        <b style={{ display: "block", fontSize: 13 }}>Install Matty&apos;s Place</b>
        <span style={{ color: "#B9C4D2" }}>Add to your home screen for 1-tap access</span>
      </div>
      <button
        type="button"
        onClick={install}
        style={{
          background: "var(--amber)",
          color: "var(--navy)",
          border: "none",
          borderRadius: 8,
          padding: "7px 12px",
          fontSize: 12.5,
          fontWeight: 700,
          cursor: "pointer",
          whiteSpace: "nowrap",
        }}
      >
        Install
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss install prompt"
        style={{
          background: "transparent",
          color: "#8FA0B4",
          border: "none",
          cursor: "pointer",
          fontSize: 16,
          padding: "2px 4px",
          lineHeight: 1,
        }}
      >
        ×
      </button>
    </div>
  );
}
