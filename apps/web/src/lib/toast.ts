/**
 * Global toast bus (122). Every mutation across the app silently hid its form
 * as its "receipt" — nine of the last ten commits (109, 115, 116, 117, 119…)
 * were variants of the same complaint. Every audit agent converged on one
 * recommendation: install a shared status surface and route every write
 * through it.
 *
 * Shape: fire a CustomEvent on the window, a single mounted component
 * listens, stacks the notes and auto-dismisses. No React context plumbing
 * (every tab-tree subtree would need a provider), no extra dep.
 *
 * Usage:
 *   import { toast } from "@/lib/toast";
 *   toast.ok("Tenant archived");
 *   toast.err("Archive failed — try again");
 *   toast.ok("Landlord added", { href: `/landlords/${id}`, label: "Open" });
 */

export type ToastKind = "ok" | "err" | "info";

export interface ToastDetail {
  id: string;
  kind: ToastKind;
  message: string;
  href?: string;
  label?: string;
  ttlMs: number;
}

export interface ToastOptions {
  href?: string;
  label?: string;
  ttlMs?: number;
}

function emit(kind: ToastKind, message: string, opts?: ToastOptions) {
  if (typeof window === "undefined") return;
  const detail: ToastDetail = {
    id: crypto.randomUUID(),
    kind,
    message,
    href: opts?.href,
    label: opts?.label,
    ttlMs: opts?.ttlMs ?? (kind === "err" ? 6000 : 3500),
  };
  window.dispatchEvent(new CustomEvent("toast", { detail }));
}

export const toast = {
  ok:   (message: string, opts?: ToastOptions) => emit("ok", message, opts),
  err:  (message: string, opts?: ToastOptions) => emit("err", message, opts),
  info: (message: string, opts?: ToastOptions) => emit("info", message, opts),
};
