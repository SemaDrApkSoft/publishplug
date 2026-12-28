import { describe, expect, it } from "vitest";
import { matchesPaystackCharge, paystackCredentials } from "./paystack-mode";

const sandbox = {
  PAYSTACK_CONNECTION_KEY: "sk_test_" + "a".repeat(40),
  PAYSTACK_DATABASE_PROOF: "b".repeat(64),
};
const live = {
  PAYSTACK_MODE: "live",
  PAYSTACK_LIVE_CONNECTION_KEY: "sk_live_" + "c".repeat(40),
  PAYSTACK_LIVE_DATABASE_PROOF: "d".repeat(64),
};
const configure = (values: Record<string, string>) => paystackCredentials((key) => values[key]);

describe("Paystack mode isolation", () => {
  it("defaults to the sandbox, even when live credentials are present", () => {
    expect(configure({
      ...sandbox,
      PAYSTACK_LIVE_CONNECTION_KEY: live.PAYSTACK_LIVE_CONNECTION_KEY,
      PAYSTACK_LIVE_DATABASE_PROOF: live.PAYSTACK_LIVE_DATABASE_PROOF,
    })).toEqual({ mode: "test", secret: sandbox.PAYSTACK_CONNECTION_KEY, proof: sandbox.PAYSTACK_DATABASE_PROOF });
  });

  it("requires explicit live mode and rejects a sandbox key or missing live proof", () => {
    expect(configure({ ...sandbox, ...live })?.mode).toBe("live");
    expect(configure({ ...sandbox, PAYSTACK_MODE: "live" })).toBeNull();
    expect(configure({ ...live, PAYSTACK_LIVE_CONNECTION_KEY: sandbox.PAYSTACK_CONNECTION_KEY })).toBeNull();
    expect(configure({ ...live, PAYSTACK_MODE: "production" })).toBeNull();
  });

  it("verifies the provider's mode, exact amount and reference, currency and card channel", () => {
    const expected = { mode: "live" as const, reference: "PP-fixture", amount: 20000 };
    const charge = { domain: "live", reference: "PP-fixture", amount: 20000, currency: "NGN", channel: "card" };
    expect(matchesPaystackCharge(expected, charge)).toBe(true);
    for (const change of [{ domain: "test" }, { amount: 20001 }, { reference: "other" }, { currency: "USD" }, { channel: "bank" }]) {
      expect(matchesPaystackCharge(expected, { ...charge, ...change })).toBe(false);
    }
  });
});
