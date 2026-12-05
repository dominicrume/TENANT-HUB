"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { ToastDetail } from "../lib/toast";

/**
 * ToastContainer — the single mounted listener for the global toast bus
 * (lib/toast.ts, 122). Fixed bottom-right; stacks newest on top; each toast
 * auto-dismisses after its ttlMs and is also dismissible by click.
 *
 * Mounted once in the dashboard layout; every subtree gets to call
 * `toast.ok(...)` without plumbing a React context through.
 */
const colours: Record<ToastDetail["kind"], { bg: string; border: string; text: string; dot: string }> = {
  ok:   { bg: "#ECF9F1", border: "#A6D9BB", text: "#1E7F4F", dot: "#1E7F4F" },
  err:  { bg: "#FDECEC", border: "#F4B4B4", text: "#B23434", dot: "#B23434" },
  info: { bg: "#EEF4FB", border: "#B9D1EA", text: "#1C4C84", dot: "#1C4C84" },
};

export function ToastContainer() {
  const [items, setItems] = useState<ToastDetail[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastDetail>).detail;
      if (!detail || !detail.message) return;
      setItems((xs) => [detail, ...xs].slice(0, 6));
      if (detail.ttlMs > 0) {
        setTimeout(() => dismiss(detail.id), detail.ttlMs);
      }
    };
    window.addEventListener("toast", onToast);
    return () => window.removeEventListener("toast", onToast);
  }, [dismiss]);

  if (items.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        bottom: 20,
        right: 20,
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        gap: 10,
        maxWidth: 380,
        pointerEvents: "none",
      }}
    >
      {items.map((t) => {
        const c = colours[t.kind];
        return (
          <div
            key={t.id}
            onClick={() => dismiss(t.id)}
            style={{
              pointerEvents: "auto",
              background: c.bg,
              border: `1px solid ${c.border}`,
              borderRadius: 10,
              padding: "10px 12px",
              fontSize: 13.5,
              fontWeight: 500,
              color: c.text,
              boxShadow: "0 6px 14px rgba(15,28,46,0.08)",
              display: "flex",
              alignItems: "center",
              gap: 10,
              cursor: "pointer",
              animation: "toastIn .18s ease-out",
            }}
          >
            <span
              aria-hidden
              style={{ width: 8, height: 8, borderRadius: "50%", background: c.dot, flex: "none" }}
            />
            <span style={{ flex: 1, lineHeight: 1.4 }}>{t.message}</span>
            {t.href && t.label && (
              <Link
                href={t.href}
                onClick={(e) => e.stopPropagation()}
                style={{ color: c.text, textDecoration: "underline", fontWeight: 700, fontSize: 12.5 }}
              >
                {t.label}
              </Link>
            )}
          </div>
        );
      })}
      <style>{`@keyframes toastIn { from { transform: translateY(8px); opacity: 0 } to { transform: translateY(0); opacity: 1 } }`}</style>
    </div>
  );
}
