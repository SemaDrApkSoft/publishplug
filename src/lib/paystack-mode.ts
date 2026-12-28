export type PaystackMode = "test" | "live";

export function configuredPaystackMode(value: unknown): PaystackMode | null {
  const mode = value ?? "test";
  return mode === "test" || mode === "live" ? mode : null;
}

export function paystackCredentials(environment: (name: string) => unknown) {
  const mode = configuredPaystackMode(environment("PAYSTACK_MODE"));
  if (!mode) return null;

  const secret = environment(mode === "live" ? "PAYSTACK_LIVE_CONNECTION_KEY" : "PAYSTACK_CONNECTION_KEY");
  const proof = environment(mode === "live" ? "PAYSTACK_LIVE_DATABASE_PROOF" : "PAYSTACK_DATABASE_PROOF");
  const validKey = mode === "live" ? /^sk_live_[a-f0-9]{40}$/ : /^sk_test_[a-f0-9]{40}$/;
  if (typeof secret !== "string" || !validKey.test(secret) ||
    typeof proof !== "string" || !/^[a-f0-9]{64}$/.test(proof)) return null;
  return { mode, secret, proof };
}

export function matchesPaystackCharge(
  expected: { mode: PaystackMode; reference: string; amount: number },
  charge: { domain: string; reference: string; amount: number; currency: string; channel?: string | undefined },
) {
  return charge.domain === expected.mode && charge.reference === expected.reference &&
    charge.amount === expected.amount && charge.currency === "NGN" && charge.channel === "card";
}
