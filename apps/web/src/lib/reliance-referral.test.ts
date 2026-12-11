/**
 * 155 — tests for mapReferralSource. Covers the three canonical buckets
 * and the empty/null cases so the forms POST never updates tenants with
 * a bad value.
 */
import { describe, it, expect } from "vitest";
import { mapReferralSource } from "./reliance-referral";

describe("mapReferralSource", () => {
  it("maps anything containing 'self' to self_referred", () => {
    expect(mapReferralSource("Self")).toBe("self_referred");
    expect(mapReferralSource("self-referral")).toBe("self_referred");
    expect(mapReferralSource("  SELF  ")).toBe("self_referred");
    expect(mapReferralSource("myself")).toBe("self_referred");
  });

  it("maps advert / online / google / facebook to via_advert", () => {
    expect(mapReferralSource("Advert")).toBe("via_advert");
    expect(mapReferralSource("Saw it online")).toBe("via_advert");
    expect(mapReferralSource("Google search")).toBe("via_advert");
    expect(mapReferralSource("Facebook ad")).toBe("via_advert");
  });

  it("maps every other non-empty value to professionally_referred", () => {
    expect(mapReferralSource("Probation officer")).toBe("professionally_referred");
    expect(mapReferralSource("DWP")).toBe("professionally_referred");
    expect(mapReferralSource("Council")).toBe("professionally_referred");
    expect(mapReferralSource("Social worker")).toBe("professionally_referred");
    expect(mapReferralSource("GP")).toBe("professionally_referred");
  });

  it("returns null for empty / nullish / whitespace-only input", () => {
    expect(mapReferralSource(null)).toBeNull();
    expect(mapReferralSource(undefined)).toBeNull();
    expect(mapReferralSource("")).toBeNull();
    expect(mapReferralSource("   ")).toBeNull();
  });
});
