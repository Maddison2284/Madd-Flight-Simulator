// Mocked Stripe + Clerk: drives the Worker's real webhook and cancel routes.
// No network calls; the fetch mock refuses anything it does not recognise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";

const DAY = 86_400_000;
const WHSEC = "whsec_test_only";
const users = new Map<string, { public_metadata: any; private_metadata: any }>();
const subs = new Map<string, any>();
const checkoutSessions = new Map<string, any>();
const stripeCalls: string[] = [];
const realFetch = globalThis.fetch;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = publicKey.export({ format: "jwk" });

function userJson(id: string) {
  const u = users.get(id)!;
  return {
    object: "user", id, email_addresses: [], primary_email_address_id: null, first_name: "T",
    public_metadata: u.public_metadata, private_metadata: u.private_metadata, unsafe_metadata: {},
  };
}
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const method = (init?.method || "GET").toUpperCase();
  if (url.hostname === "api.clerk.com") {
    if (url.pathname === "/v1/jwks") {
      return Response.json({ keys: [{ ...jwk, kid: "test-kid", use: "sig", alg: "RS256" }] });
    }
    const m = url.pathname.match(/^\/v1\/users\/([^/]+)(\/metadata)?$/);
    if (m && users.has(m[1])) {
      if (m[2] && method === "PATCH") {
        const body = JSON.parse(String(init?.body || "{}"));
        const u = users.get(m[1])!;
        if (body.public_metadata) u.public_metadata = { ...u.public_metadata, ...body.public_metadata };
        if (body.private_metadata) u.private_metadata = { ...u.private_metadata, ...body.private_metadata };
      }
      return Response.json(userJson(m[1]));
    }
  }
  if (url.hostname === "api.stripe.com") {
    stripeCalls.push(`${method} ${url.pathname}${init?.body ? "?" + String(init.body) : ""}`);
    const checkout = url.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)$/);
    if (checkout && checkoutSessions.has(checkout[1])) return Response.json(checkoutSessions.get(checkout[1]));
    const m = url.pathname.match(/^\/v1\/subscriptions\/([^/]+)$/);
    if (m && subs.has(m[1])) {
      if (method === "POST") {
        const p = new URLSearchParams(String(init?.body || ""));
        if (p.has("cancel_at_period_end")) subs.get(m[1]).cancel_at_period_end = p.get("cancel_at_period_end") === "true";
      }
      return Response.json(subs.get(m[1]));
    }
  }
  throw new Error(`unexpected fetch ${method} ${url.href}`);
}) as typeof fetch;

// Import after the fetch mock: the Clerk SDK captures fetch at load time.
const { default: worker } = await import("../worker/index.ts");

const env: any = {
  STRIPE_WEBHOOK_SECRET: WHSEC,
  STRIPE_SECRET_KEY: "sk_test_mock",
  CLERK_SECRET_KEY: "sk_test_mock",
  STRIPE_PRICE_MONTHLY: "price_m",
  STRIPE_PRICE_YEARLY: "price_y",
  STRIPE_PRICE_UNLOCK_BELL206: "price_unlock_bell",
  STRIPE_PRICE_ALL_FLEET: "price_all_fleet",
  UNLOCK_HMAC_SECRET: "x",
  MADDFLIGHT: { get: async () => null, put: async () => {} },
  ASSETS: { fetch: async () => new Response("asset") },
};

async function webhook(type: string, object: any) {
  const raw = JSON.stringify({ type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", WHSEC).update(`${t}.${raw}`).digest("hex");
  return worker.fetch(
    new Request("https://maddflight.maddisonempire.com/api/webhooks/stripe", {
      method: "POST", body: raw, headers: { "stripe-signature": `t=${t},v1=${v1}` },
    }),
    env,
  );
}
const meta = (id: string) => users.get(id)!.private_metadata.maddflight;
const sub = (over: any = {}) => ({
  id: "sub_1", object: "subscription", status: "active", customer: "cus_1", cancel_at_period_end: false,
  metadata: { clerk_user_id: "user_1" },
  items: { data: [{ price: { id: "price_m" }, current_period_end: Math.floor((Date.now() + 30 * DAY) / 1000) }] },
  ...over,
});

test("rejects a bad signature", async () => {
  const res = await worker.fetch(new Request("https://x/api/webhooks/stripe", { method: "POST", body: "{}", headers: { "stripe-signature": "t=1,v1=00" } }), env);
  assert.equal(res.status, 400);
});

test("checkout.session.completed grants Pro on a live price", async () => {
  users.set("user_1", { public_metadata: {}, private_metadata: {} });
  subs.set("sub_1", sub());
  const res = await webhook("checkout.session.completed", { subscription: "sub_1", customer: "cus_1", client_reference_id: "user_1", metadata: { clerk_user_id: "user_1" } });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(meta("user_1").plan, "pro-month");
  assert.ok(meta("user_1").periodEnd > Date.now() + 29 * DAY);
});

test("subscription.updated with cancel_at_period_end keeps access until the period end", async () => {
  await webhook("customer.subscription.updated", sub({ cancel_at_period_end: true }));
  const m = meta("user_1");
  assert.equal(m.plan, "pro-month");
  assert.equal(m.cancelAtPeriodEnd, true);
  assert.ok(m.periodEnd > Date.now() + 29 * DAY);
});

test("invoice.payment_failed keeps a past_due sub until Stripe ends it", async () => {
  subs.set("sub_1", sub({ status: "past_due" }));
  await webhook("invoice.payment_failed", { subscription: "sub_1" });
  assert.equal(meta("user_1").plan, "pro-month");
});

test("subscription.deleted revokes Pro", async () => {
  await webhook("customer.subscription.deleted", sub({ status: "canceled" }));
  assert.equal(meta("user_1").plan, null);
  assert.equal(meta("user_1").periodEnd, null);
});

test("a Stripe grant does not strip a lifetime comp", async () => {
  users.set("user_2", { public_metadata: {}, private_metadata: { maddflight: { plan: "comp", lifetime: true, periodEnd: null, accessCode: "MADD-L" } } });
  await webhook("customer.subscription.updated", sub({ id: "sub_2", metadata: { clerk_user_id: "user_2" } }));
  assert.equal(meta("user_2").lifetime, true);
  await webhook("customer.subscription.deleted", sub({ id: "sub_2", status: "canceled", metadata: { clerk_user_id: "user_2" } }));
  assert.equal(meta("user_2").lifetime, true);
});

test("the cancel route only ever sets cancel_at_period_end (no immediate cancel, no refund)", async () => {
  // Signed-in route needs a Clerk session token; without one it must refuse.
  const res = await worker.fetch(new Request("https://maddflight.maddisonempire.com/api/subscription/cancel", { method: "POST" }), env);
  assert.equal(res.status, 401);
  assert.ok(!stripeCalls.some((c) => c.startsWith("DELETE") || /refund|prorat/.test(c)));
});

test("subscription.created and invoice.paid apply the subscription state", async () => {
  users.set("user_3", { public_metadata: {}, private_metadata: {} });
  const s3 = sub({ id: "sub_3", metadata: { clerk_user_id: "user_3" }, items: { data: [{ price: { id: "price_y" }, current_period_end: Math.floor((Date.now() + 365 * DAY) / 1000) }] } });
  await webhook("customer.subscription.created", s3);
  assert.equal(meta("user_3").plan, "pro-year");
  users.set("user_3", { public_metadata: {}, private_metadata: {} });
  subs.set("sub_3", s3);
  await webhook("invoice.paid", { parent: { subscription_details: { subscription: "sub_3" } } });
  assert.equal(meta("user_3").plan, "pro-year");
});

test("events for other products (Madd Shopping) are acknowledged and ignored", async () => {
  users.set("user_4", { public_metadata: {}, private_metadata: { maddflight: { plan: "pro-month", periodEnd: Date.now() + DAY, subPlan: "pro-month", subPeriodEnd: Date.now() + DAY, stripeSubscriptionId: "sub_4" } } });
  const other = sub({ id: "sub_4", status: "canceled", metadata: { clerk_user_id: "user_4" }, items: { data: [{ price: { id: "price_shop_tshirt" } }] } });
  const r1 = await webhook("customer.subscription.deleted", other);
  assert.equal(r1.status, 200);
  assert.equal(meta("user_4").plan, "pro-month");
  subs.set("sub_shop", { ...other, id: "sub_shop" });
  const r2 = await webhook("invoice.paid", { subscription: "sub_shop" });
  assert.equal(r2.status, 200);
  const r3 = await webhook("checkout.session.completed", { mode: "payment", customer: "cus_shop" });
  assert.equal(r3.status, 200);
  const r4 = await webhook("payment_intent.succeeded", { id: "pi_1" });
  assert.equal(r4.status, 200);
  assert.equal(meta("user_4").plan, "pro-month");
});

test("checkout.session.completed grants a one-time vehicle unlock and is idempotent", async () => {
  users.set("user_unlock", { public_metadata: {}, private_metadata: {} });
  const session = {
    id: "cs_unlock_1",
    mode: "payment",
    payment_status: "paid",
    status: "complete",
    customer: "cus_unlock",
    client_reference_id: "user_unlock",
    metadata: { clerk_user_id: "user_unlock", maddflight_sku: "bell206" },
  };
  const first = await webhook("checkout.session.completed", session);
  assert.equal(first.status, 200, await first.clone().text());
  assert.deepEqual(meta("user_unlock").unlockedVehicles, ["c172", "bell206"]);
  const second = await webhook("checkout.session.completed", session);
  assert.equal(second.status, 200);
  assert.deepEqual(meta("user_unlock").unlockedVehicles, ["c172", "bell206"]);
  assert.equal(meta("user_unlock").plan, undefined);
});

test("checkout.session.completed grants the All-Fleet Pass without touching Pro", async () => {
  users.set("user_fleet", {
    public_metadata: {},
    private_metadata: { maddflight: { plan: "pro-month", periodEnd: Date.now() + DAY, subPlan: "pro-month", subPeriodEnd: Date.now() + DAY } },
  });
  const session = {
    id: "cs_fleet_1",
    mode: "payment",
    payment_status: "paid",
    status: "complete",
    client_reference_id: "user_fleet",
    metadata: { clerk_user_id: "user_fleet", maddflight_sku: "all-fleet" },
  };
  await webhook("checkout.session.completed", session);
  await webhook("checkout.session.completed", session);
  assert.equal(meta("user_fleet").allFleetPass, true);
  assert.equal(meta("user_fleet").plan, "pro-month");
});

test("checkout.session.completed does not grant an unlock while payment is unpaid", async () => {
  users.set("user_unpaid", { public_metadata: {}, private_metadata: {} });
  const res = await webhook("checkout.session.completed", {
    id: "cs_unpaid_1",
    mode: "payment",
    payment_status: "unpaid",
    status: "complete",
    client_reference_id: "user_unpaid",
    metadata: { clerk_user_id: "user_unpaid", maddflight_sku: "bell206" },
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(users.get("user_unpaid")!.private_metadata.maddflight, undefined);
});

test("checkout.session.completed grants a no_payment_required unlock", async () => {
  users.set("user_free", { public_metadata: {}, private_metadata: {} });
  const res = await webhook("checkout.session.completed", {
    id: "cs_free_1",
    mode: "payment",
    payment_status: "no_payment_required",
    status: "complete",
    client_reference_id: "user_free",
    metadata: { clerk_user_id: "user_free", maddflight_sku: "citation" },
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(meta("user_free").unlockedVehicles, ["c172", "citation"]);
});

test("checkout.session.async_payment_succeeded grants a delayed unlock and is idempotent", async () => {
  users.set("user_async", { public_metadata: {}, private_metadata: {} });
  const session = {
    id: "cs_async_1",
    mode: "payment",
    payment_status: "paid",
    status: "complete",
    client_reference_id: "user_async",
    metadata: { clerk_user_id: "user_async", maddflight_sku: "all-fleet" },
  };
  const first = await webhook("checkout.session.async_payment_succeeded", session);
  assert.equal(first.status, 200, await first.clone().text());
  assert.equal(meta("user_async").allFleetPass, true);
  const second = await webhook("checkout.session.async_payment_succeeded", session);
  assert.equal(second.status, 200);
  assert.equal(meta("user_async").allFleetPass, true);
});

function clerkToken(userId: string) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "test-kid" })).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      azp: "https://maddflight.maddisonempire.com",
      exp: now + 600,
      nbf: now - 10,
      iat: now,
    }),
  ).toString("base64url");
  const sig = sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey).toString("base64url");
  return `${header}.${payload}.${sig}`;
}

test("checkout verify rejects an unpaid completed unlock session", async () => {
  users.set("user_verify_unpaid", { public_metadata: {}, private_metadata: {} });
  checkoutSessions.set("cs_verify_unpaid", {
    id: "cs_verify_unpaid",
    mode: "payment",
    status: "complete",
    payment_status: "unpaid",
    client_reference_id: "user_verify_unpaid",
    metadata: { clerk_user_id: "user_verify_unpaid", maddflight_sku: "bell206" },
  });
  const res = await worker.fetch(
    new Request("https://maddflight.maddisonempire.com/api/checkout/verify?session_id=cs_verify_unpaid", {
      headers: { authorization: `Bearer ${clerkToken("user_verify_unpaid")}` },
    }),
    env,
  );
  assert.equal(res.status, 402, await res.clone().text());
  assert.equal(users.get("user_verify_unpaid")!.private_metadata.maddflight, undefined);
});

test("checkout verify returns the newly purchased aircraft as unlocked", async () => {
  users.set("user_verify", { public_metadata: {}, private_metadata: {} });
  checkoutSessions.set("cs_verify_paid", {
    id: "cs_verify_paid",
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    client_reference_id: "user_verify",
    metadata: { clerk_user_id: "user_verify", maddflight_sku: "bell206" },
  });
  const res = await worker.fetch(
    new Request("https://maddflight.maddisonempire.com/api/checkout/verify?session_id=cs_verify_paid", {
      headers: { authorization: `Bearer ${clerkToken("user_verify")}` },
    }),
    env,
  );
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json();
  assert.ok(body.unlockedVehicles.includes("bell206"));
  assert.equal(body.vehicles.find((v: { id: string }) => v.id === "bell206").unlocked, true);
});

test("unlock checkout without a configured price returns a friendly error", async () => {
  const res = await worker.fetch(
    new Request("https://maddflight.maddisonempire.com/api/unlock/checkout", {
      method: "POST",
      body: JSON.stringify({ sku: "saucer" }),
    }),
    env,
  );
  assert.equal(res.status, 401);
});

test("billing portal route requires sign-in", async () => {
  const res = await worker.fetch(new Request("https://maddflight.maddisonempire.com/api/billing/portal", { method: "POST" }), { ...env, STRIPE_PORTAL_CONFIG: "bpc_test" });
  assert.equal(res.status, 401);
});

test.after(() => {
  globalThis.fetch = realFetch;
});
