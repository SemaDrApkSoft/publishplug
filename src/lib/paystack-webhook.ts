/** Paystack signs the request bytes, including JSON whitespace. */
export async function verifyPaystackSignature(raw: ArrayBuffer, supplied: string | null, secret: string) {
  if (!supplied || !/^[0-9a-f]{128}$/i.test(supplied)) return false;
  const signature = Uint8Array.from(supplied.match(/../g)!, (pair) => Number.parseInt(pair, 16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("HMAC", key, signature, raw);
}
