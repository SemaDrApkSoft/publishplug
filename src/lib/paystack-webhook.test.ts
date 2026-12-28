import { createHmac, webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyPaystackSignature } from "./paystack-webhook";

describe("Paystack webhook signatures", () => {
  const secret = "fixture-only-secret";
  const event = '{ "event": "charge.success", "data": {"reference":"PP-fixture"} }\n';
  const raw = new TextEncoder().encode(event).buffer;
  const signature = createHmac("sha512", secret).update(event).digest("hex");
  beforeEach(() => vi.stubGlobal("crypto", webcrypto));
  afterEach(() => vi.unstubAllGlobals());

  it("verifies the exact bytes of a signed event", async () => {
    expect(await verifyPaystackSignature(raw, signature, secret)).toBe(true);
    const reserialized = new TextEncoder().encode(JSON.stringify(JSON.parse(event))).buffer;
    expect(await verifyPaystackSignature(reserialized, signature, secret)).toBe(false);
  });

  it("rejects missing signatures, malformed signatures, and events signed for another account", async () => {
    expect(await verifyPaystackSignature(raw, null, secret)).toBe(false);
    expect(await verifyPaystackSignature(raw, "invalid", secret)).toBe(false);
    expect(await verifyPaystackSignature(raw, signature, "other-fixture-secret")).toBe(false);
  });
});
