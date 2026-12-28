import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { configuredPaystackMode, matchesPaystackCharge, paystackCredentials } from "./paystack-mode";
import { verifyPaystackSignature } from "./paystack-webhook";

const selection = z.object({
  code: z.string().min(1).max(80),
  tier: z.enum(["standard", "premium"]).nullable().optional(),
  quantity: z.number().int().positive().max(1000000),
}).strict();
const checkoutRequest = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("original"), bookId: z.string().uuid(), amountMinor: z.number().int().positive().safe() }),
  z.object({ kind: z.literal("additional"), bookId: z.string().uuid(), amountMinor: z.number().int().positive().safe(), selections: z.array(selection).min(1).max(15) }),
]);
const checkoutRecord = z.object({
  id: z.string().uuid(),
  book_id: z.string().uuid(),
  amount_minor: z.number().int().positive().safe(),
  authorization_url: z.string().nullable(),
  settled: z.boolean().optional(),
  provider_mode: z.enum(["test", "live"]),
});
const referencePattern = /^PP-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const checkoutUrlPattern = /^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]+$/;
const verified = z.object({
  id: z.number().int().positive().safe(),
  reference: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  domain: z.string(),
  channel: z.string().optional(),
  authorization: z.unknown().optional(),
});

const cardAuthorization = z.object({ brand: z.string().nullish(), last4: z.string().regex(/^\d{4}$/) });
const reconcileRequest = z.object({ checkoutId: z.string().uuid() }).strict();
const statusRequest = z.object({ bookId: z.string().uuid(), checkoutId: z.string().uuid() }).strict();

class CheckoutError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function configuration(env: unknown) {
  const bindings = (env ?? {}) as Record<string, unknown>;
  const credentials = paystackCredentials((name) => bindings[name] ?? process.env[name]);
  const origin = bindings["PAYSTACK_CALLBACK_ORIGIN"] ?? process.env["PAYSTACK_CALLBACK_ORIGIN"];
  const supabaseUrl = import.meta.env["VITE_SUPABASE_URL"] || process.env["SUPABASE_URL"];
  const supabaseKey = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] || process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!credentials || typeof origin !== "string" || !/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
    !supabaseUrl || !supabaseKey) {
    throw new CheckoutError("Paystack checkout is unavailable.", 503);
  }
  return { ...credentials, origin, supabaseUrl, supabaseKey };
}

function database(config: ReturnType<typeof configuration>, token?: string) {
  return createClient(config.supabaseUrl, config.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
  });
}

async function paystack(secret: string, path: string, payload?: object): Promise<unknown> {
  const response = await fetch(`https://api.paystack.co/transaction/${path}`, {
    method: payload ? "POST" : "GET",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: payload ? JSON.stringify(payload) : null,
    signal: AbortSignal.timeout(15000),
  });
  const result: unknown = await response.json();
  // A checkout can exist locally even if the provider never initialized it.
  if (path.startsWith("verify/") && (response.status === 400 || response.status === 404) &&
    z.object({ status: z.literal(false), message: z.string() }).safeParse(result).data?.message === "Transaction reference not found.") {
    return { status: "pending" };
  }
  const envelope = z.object({ status: z.literal(true), data: z.unknown() }).safeParse(result);
  if (!response.ok || !envelope.success) throw new CheckoutError("Paystack could not complete this request. Please try again.", 502);
  return envelope.data.data;
}

function authorizationToken(request: Request) {
  return request.headers.get("authorization")?.match(/^Bearer ([a-zA-Z0-9_.-]+)$/)?.[1];
}

async function checkStatus(request: Request, config: ReturnType<typeof configuration>) {
  const token = authorizationToken(request);
  if (!token) throw new CheckoutError("Sign in to check payment status.", 401);
  const parsed = statusRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new CheckoutError("Invalid payment status request.", 400);
  const { bookId, checkoutId } = parsed.data;
  const match = await database(config, token).rpc("owns_paystack_checkout", {
    p_book: bookId,
    p_intent: checkoutId,
    p_mode: config.mode,
  });
  if (match.error) throw new CheckoutError("Payment status is temporarily unavailable. Please retry.", 503);
  if (!match.data) throw new CheckoutError("Checkout could not be located.", 404);
  return reply(await complete(`PP-${checkoutId}`, config));
}

async function reconcile(request: Request, config: ReturnType<typeof configuration>) {
  const token = authorizationToken(request);
  if (!token) throw new CheckoutError("Sign in as an administrator to reconcile payments.", 401);
  const client = database(config, token);
  const { data: { user }, error } = await client.auth.getUser(token);
  if (error || !user) throw new CheckoutError("Sign in as an administrator to reconcile payments.", 401);
  const role = await client.rpc("has_role", { _user_id: user.id, _role: "admin" });
  if (role.error) throw new CheckoutError("Could not verify administrator access. Please retry.", 503);
  if (!role.data) throw new CheckoutError("Only administrators can reconcile Paystack payments.", 403);

  const parsed = reconcileRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new CheckoutError("Invalid reconciliation request.", 400);
  return reply(await complete(`PP-${parsed.data.checkoutId}`, config));
}

async function initialize(request: Request, config: ReturnType<typeof configuration>) {
  const token = authorizationToken(request);
  if (!token) throw new CheckoutError("Sign in to start checkout.", 401);
  const client = database(config, token);
  const { data: { user }, error: authError } = await client.auth.getUser(token);
  if (authError || !user?.email || !user.email_confirmed_at) throw new CheckoutError("Sign in with a verified email to pay.", 401);

  const parsed = checkoutRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new CheckoutError("Invalid checkout details.", 400);
  const input = parsed.data;
  const { data, error } = await client.rpc("start_paystack_checkout", {
    p_book: input.bookId,
    p_kind: input.kind,
    p_total_minor: input.amountMinor,
    p_mode: config.mode,
    p_selections: input.kind === "additional" ? input.selections : null,
  });
  if (error) throw new CheckoutError(error.code === "P0001" ? error.message : "Checkout is temporarily unavailable.", 409);
  const intent = checkoutRecord.parse(data);
  if (intent.provider_mode !== config.mode) throw new CheckoutError("Checkout belongs to another payment environment.", 409);
  if (intent.authorization_url) return reply({ url: intent.authorization_url });

  const response = await paystack(config.secret, "initialize", {
    email: user.email,
    amount: intent.amount_minor,
    currency: "NGN",
    channels: ["card"],
    reference: `PP-${intent.id}`,
    callback_url: `${config.origin}/api/paystack/return`,
  });
  const initialized = z.object({ authorization_url: z.string().regex(checkoutUrlPattern), reference: z.string() }).parse(response);
  if (initialized.reference !== `PP-${intent.id}`) throw new CheckoutError("Paystack returned an unexpected reference.", 502);

  const saved = await database(config).rpc("get_paystack_payment", {
    p_intent: intent.id, p_proof: config.proof, p_url: initialized.authorization_url, p_mode: config.mode,
  });
  if (saved.error) throw new CheckoutError("Checkout is temporarily unavailable. Please try again.", 503);
  return reply({ url: checkoutRecord.parse(saved.data).authorization_url });
}

async function complete(reference: string, config: ReturnType<typeof configuration>) {
  const id = reference.match(referencePattern)?.[1];
  if (!id) throw new CheckoutError("Unknown payment reference.", 404);
  const db = database(config);
  const record = await db.rpc("get_paystack_payment", { p_intent: id, p_proof: config.proof, p_mode: config.mode });
  if (record.error) throw new CheckoutError("Checkout verification is temporarily unavailable.", 503);
  if (!record.data) throw new CheckoutError("Checkout could not be located.", 404);
  const intent = checkoutRecord.parse(record.data);
  if (intent.provider_mode !== config.mode) throw new CheckoutError("Checkout could not be located.", 404);
  if (intent.settled) return { book: intent.book_id, status: "paid" };
  const result = await paystack(config.secret, `verify/${encodeURIComponent(reference)}`);
  if (z.object({ status: z.string() }).parse(result).status !== "success") {
    return { book: intent.book_id, status: "pending" };
  }
  const transaction = verified.parse(result);
  const card = cardAuthorization.safeParse(transaction.authorization);
  if (!matchesPaystackCharge({ mode: config.mode, reference, amount: intent.amount_minor }, transaction) || !card.success) {
    return { book: intent.book_id, status: "review" };
  }

  const confirmed = await db.rpc("confirm_paystack_payment", {
    p_intent: id,
    p_proof: config.proof,
    p_amount: transaction.amount,
    p_transaction: String(transaction.id),
    p_brand: card.data.brand ?? "Card",
    p_last4: card.data.last4,
    p_mode: config.mode,
  });
  if (confirmed.error) throw new CheckoutError("Payment confirmation is temporarily unavailable.", 503);
  return { book: intent.book_id, status: confirmed.data === "paid" ? "paid" : "review" };
}

async function webhook(request: Request, config: ReturnType<typeof configuration>) {
  const maxBytes = 64 * 1024;
  const signature = request.headers.get("x-paystack-signature");
  if (!signature) return reply({ error: "Invalid Paystack signature." }, 401);
  if (Number(request.headers.get("content-length")) > maxBytes) return reply({ error: "Event is too large." }, 413);
  const body = await request.arrayBuffer();
  if (body.byteLength > maxBytes) return reply({ error: "Event is too large." }, 413);
  if (!await verifyPaystackSignature(body, signature, config.secret)) {
    return reply({ error: "Invalid Paystack signature." }, 401);
  }

  const event = z.object({ event: z.string(), data: z.unknown() })
    .safeParse(await new Response(body).json().catch(() => null));
  if (!event.success) return reply({ error: "Invalid Paystack event." }, 400);
  if (event.data.event !== "charge.success") return reply({ received: true });

  const charge = z.object({ reference: z.string() }).safeParse(event.data.data);
  if (!charge.success) return reply({ error: "Payment reference is missing." }, 400);
  const { reference } = charge.data;
  if (!referencePattern.test(reference)) return reply({ received: true });

  try {
    const result = await complete(reference, config);
    if (result.status === "pending") return reply({ error: "Payment verification is pending." }, 503);
    return reply({ received: true });
  } catch (error) {
    if (error instanceof CheckoutError && error.status === 404) return reply({ received: true });
    throw error;
  }
}

export async function handlePaystack(request: Request, env: unknown): Promise<Response | undefined> {
  const url = new URL(request.url);
  if (!["/api/paystack/start", "/api/paystack/return", "/api/paystack/status", "/api/paystack/reconcile", "/api/paystack/webhook", "/api/paystack/config"].includes(url.pathname)) return;
  try {
    const config = configuration(env);
    if (url.pathname === "/api/paystack/config" && request.method === "GET") return reply({ mode: config.mode, available: true });
    if (url.pathname === "/api/paystack/webhook" && request.method === "POST") return await webhook(request, config);
    if (url.pathname === "/api/paystack/reconcile" && request.method === "POST") return await reconcile(request, config);
    if (url.pathname === "/api/paystack/status" && request.method === "POST") return await checkStatus(request, config);
    if (url.pathname === "/api/paystack/start" && request.method === "POST") return await initialize(request, config);
    if (url.pathname === "/api/paystack/return" && request.method === "GET") {
      const reference = url.searchParams.get("reference") ?? url.searchParams.get("trxref") ?? "";
      const { book, status } = await complete(reference, config);
      return new Response(null, {
        status: 303,
        headers: { location: `${config.origin}/books/${book}?payment=${status}`, "cache-control": "no-store" },
      });
    }
    return reply({ error: "Method not allowed." }, 405);
  } catch (error) {
    if (error instanceof CheckoutError) {
      if (url.pathname === "/api/paystack/config" && request.method === "GET") {
        const bindings = (env ?? {}) as Record<string, unknown>;
        return reply({ mode: configuredPaystackMode(bindings["PAYSTACK_MODE"] ?? process.env["PAYSTACK_MODE"]), available: false });
      }
      return reply({ error: error.message }, error.status);
    }
    console.error("Paystack checkout request failed");
    return reply({ error: "Checkout is temporarily unavailable. Please try again." }, 502);
  }
}
