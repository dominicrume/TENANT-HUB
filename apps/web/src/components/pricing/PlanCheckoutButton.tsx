"use client";

import { useState } from "react";

interface PlanCheckoutButtonProps {
  tier: "starter" | "professional" | "enterprise";
  cta: string;
  className: string;
}

export function PlanCheckoutButton({ tier, cta, className }: PlanCheckoutButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCheckout() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/subscriptions/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier }),
      });
      const data = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!res.ok || !data?.url) {
        setError(data?.error ?? "Unable to start checkout. Please try again.");
        setLoading(false);
        return;
      }
      window.location.assign(data.url);
    } catch {
      setError("Network error while starting checkout. Please try again.");
      setLoading(false);
    }
  }

  return (
    <div className="mt-auto flex flex-col">
      <button
        type="button"
        onClick={handleCheckout}
        disabled={loading}
        className={`${className} w-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-60`}
      >
        {loading ? "Redirecting to Stripe…" : cta}
      </button>
      {error && (
        <p role="alert" className="mt-2.5 text-center text-xs font-medium text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
