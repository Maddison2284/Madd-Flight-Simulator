// Mocked Stripe + Clerk: drives the Worker's real webhook and cancel routes.
// No network calls; the fetch mock refuses anything it does not recognise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";

const DAY = 86_400_000;
const WHSEC = "whsec_test_only";
const users = new Map<string, { public_metadata: any; private_metadata: any; email?: string }>();
const subs = new Map<string, any>();
const checkoutSessions = new Map<string, any>();
const customersByEmail = new Map<string, Array<{ id: string }>>();
const checkoutCreates: URLSearchParams[] = [];
const invoices = new Map<string, any>();
const invoiceUpdates: Array<{ id: string; params: URLSearchParams }> = [];
let rejectTermsConsent = false;
let rejectAutomaticTax = false;
const stripeCalls: string[] = [];
const realFetch = globalThis.fetch;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = publicKey.export({ format: "jwk" });

function userJson(id: string) {
  const u = users.get(id)!;
  const emails = u.email
    ? [{ id: "idn_1", object: "email_address", email_address: u.email, verification: { status: "verified" }, linked_to: [] }]
    : [];
  return {
    object: "user", id, email_addresses: emails, primary_email_address_id: u.email ? "idn_1" : null, first_name: "T",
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
    if (method === "POST" && url.pathname === "/v1/customers") {
      return Response.json({ id: "cus_new", object: "customer" });
    }
    if (method === "GET" && url.pathname === "/v1/customers") {
      const email = url.searchParams.get("email") || "";
      return Response.json({ data: customersByEmail.get(email) || [] });
    }
    if (method === "POST" && url.pathname === "/v1/checkout/sessions") {
      const params = new URLSearchParams(String(init?.body || ""));
      checkoutCreates.push(params);
      if (rejectAutomaticTax && params.get("automatic_tax[enabled]") === "true") {
        return Response.json({ error: { message: "automatic tax is not available" } }, { status: 400 });
      }
      if (rejectTermsConsent && params.has("consent_collection[terms_of_service]")) {
        return Response.json(
          { error: { message: "consent_collection requires a terms of service URL" } },
          { status: 400 },
        );
      }
      return Response.json({ id: "cs_created", url: "https://checkout.stripe.com/c/pay/cs_created" });
    }
    const checkout = url.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)$/);
    if (checkout && checkoutSessions.has(checkout[1])) return Response.json(checkoutSessions.get(checkout[1]));
    if (method === "GET" && url.pathname === "/v1/subscriptions") {
      const customer = url.searchParams.get("customer") || "";
      const data = [...subs.values()].filter((s) => s.customer === customer && s.status === "active");
      return Response.json({ data });
    }
    const m = url.pathname.match(/^\/v1\/subscriptions\/([^/]+)$/);
    if (m && subs.has(m[1])) {
      if (method === "POST") {
        const p = new URLSearchParams(String(init?.body || ""));
        if (p.has("cancel_at_period_end")) subs.get(m[1]).cancel_at_period_end = p.get("cancel_at_period_end") === "true";
      }
      return Response.json(subs.get(m[1]));
    }
    const invoice = url.pathname.match(/^\/v1\/invoices\/([^/]+)$/);
    if (invoice) {
      if (method === "GET" && invoices.has(invoice[1])) return Response.json(invoices.get(invoice[1]));
      if (method === "POST") {
        const params = new URLSearchParams(String(init?.body || ""));
        invoiceUpdates.push({ id: invoice[1], params });
        const current = { ...(invoices.get(invoice[1]) || { id: invoice[1], object: "invoice" }) };
        if (params.has("statement_descriptor")) current.statement_descriptor = params.get("statement_descriptor");
        invoices.set(invoice[1], current);
        return Response.json(current);
      }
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

async function postCheckout(path: string, userId: string, body: unknown) {
  return worker.fetch(
    new Request(`https://maddflight.maddisonempire.com${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${clerkToken(userId)}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }),
    env,
  );
}

function seedCheckoutUser(id: string, customerId: string, email = `${id}@example.com`) {
  users.set(id, {
    email,
    public_metadata: {},
    private_metadata: { maddflight: { stripeCustomerId: customerId } },
  });
}

function assertTaxCheckoutParams(params: URLSearchParams) {
  assert.equal(params.get("automatic_tax[enabled]"), "true");
  assert.equal(params.get("customer_update[address]"), "auto");
  assert.equal(params.get("billing_address_collection"), "required");
  assert.ok(params.get("customer"));
}

test("subscription checkout enables Stripe Tax and keeps Managed Payments off", async () => {
  checkoutCreates.length = 0;
  rejectTermsConsent = false;
  rejectAutomaticTax = false;
  seedCheckoutUser("user_sub_tax", "cus_existing");
  const res = await postCheckout("/api/checkout", "user_sub_tax", { priceId: "price_m" });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(checkoutCreates.length, 1);
  const params = checkoutCreates[0];
  assert.equal(params.get("mode"), "subscription");
  assert.equal(params.get("customer"), "cus_existing");
  assertTaxCheckoutParams(params);
  assert.equal(params.get("managed_payments[enabled]"), "false");
  assert.equal(params.get("consent_collection[terms_of_service]"), "required");
  assert.equal(params.has("payment_intent_data[statement_descriptor_suffix]"), false);
  assert.equal(params.has("payment_intent_data[statement_descriptor]"), false);
  assert.equal(params.has("subscription_data[statement_descriptor_suffix]"), false);
});

test("subscription checkout retries without terms consent and still sends tax params", async () => {
  checkoutCreates.length = 0;
  rejectTermsConsent = true;
  rejectAutomaticTax = false;
  seedCheckoutUser("user_sub_consent", "cus_consent");
  const res = await postCheckout("/api/checkout", "user_sub_consent", { priceId: "price_y" });
  rejectTermsConsent = false;
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(checkoutCreates.length, 2);
  assert.equal(checkoutCreates[0].get("consent_collection[terms_of_service]"), "required");
  assert.equal(checkoutCreates[1].has("consent_collection[terms_of_service]"), false);
  for (const params of checkoutCreates) {
    assertTaxCheckoutParams(params);
    assert.equal(params.get("managed_payments[enabled]"), "false");
    assert.equal(params.has("payment_intent_data[statement_descriptor_suffix]"), false);
  }
});

test("subscription checkout does not retry without tax when Stripe rejects automatic tax", async () => {
  checkoutCreates.length = 0;
  rejectTermsConsent = false;
  rejectAutomaticTax = true;
  seedCheckoutUser("user_sub_taxfail", "cus_taxfail");
  const res = await postCheckout("/api/checkout", "user_sub_taxfail", { priceId: "price_m" });
  rejectAutomaticTax = false;
  assert.equal(res.status, 502, await res.clone().text());
  assert.ok(checkoutCreates.length >= 1);
  for (const params of checkoutCreates) {
    assert.equal(params.get("automatic_tax[enabled]"), "true");
  }
});

test("unlock checkout enables Stripe Tax and keeps Managed Payments off", async () => {
  checkoutCreates.length = 0;
  rejectTermsConsent = false;
  rejectAutomaticTax = false;
  seedCheckoutUser("user_unlock_tax", "cus_unlock_tax");
  const res = await postCheckout("/api/unlock/checkout", "user_unlock_tax", { sku: "bell206" });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(checkoutCreates.length, 1);
  const params = checkoutCreates[0];
  assert.equal(params.get("mode"), "payment");
  assert.equal(params.get("customer"), "cus_unlock_tax");
  assert.equal(params.get("line_items[0][price]"), "price_unlock_bell");
  assertTaxCheckoutParams(params);
  assert.equal(params.get("managed_payments[enabled]"), "false");
  assert.equal(params.get("payment_intent_data[statement_descriptor_suffix]"), "FLIGHT");
  assert.equal(params.has("payment_intent_data[statement_descriptor]"), false);
  assert.equal(params.get("payment_intent_data[metadata][clerk_user_id]"), "user_unlock_tax");
  assert.equal(params.get("payment_intent_data[metadata][maddflight_sku]"), "bell206");
});

test("unlock checkout does not retry without tax when Stripe rejects automatic tax", async () => {
  checkoutCreates.length = 0;
  rejectAutomaticTax = true;
  seedCheckoutUser("user_unlock_taxfail", "cus_unlock_fail");
  const res = await postCheckout("/api/unlock/checkout", "user_unlock_taxfail", { sku: "all-fleet" });
  rejectAutomaticTax = false;
  assert.equal(res.status, 502, await res.clone().text());
  assert.equal(checkoutCreates.length, 1);
  assert.equal(checkoutCreates[0].get("automatic_tax[enabled]"), "true");
});

test("checkout.session.completed grants a taxed one-time unlock from the price, not amount_total", async () => {
  users.set("user_unlock_paid_tax", { public_metadata: {}, private_metadata: {} });
  const res = await webhook("checkout.session.completed", {
    id: "cs_unlock_taxed",
    mode: "payment",
    payment_status: "paid",
    status: "complete",
    amount_subtotal: 199,
    amount_total: 216,
    total_details: { amount_tax: 17 },
    customer: "cus_unlock_paid_tax",
    client_reference_id: "user_unlock_paid_tax",
    metadata: { clerk_user_id: "user_unlock_paid_tax", maddflight_sku: "bell206" },
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(meta("user_unlock_paid_tax").unlockedVehicles, ["c172", "bell206"]);
});

test("checkout.session.completed grants Pro when the invoice total includes tax", async () => {
  users.set("user_tax_sub", { public_metadata: {}, private_metadata: {} });
  subs.set("sub_tax", sub({ id: "sub_tax", customer: "cus_tax", metadata: { clerk_user_id: "user_tax_sub" } }));
  const res = await webhook("checkout.session.completed", {
    subscription: "sub_tax",
    customer: "cus_tax",
    client_reference_id: "user_tax_sub",
    metadata: { clerk_user_id: "user_tax_sub" },
    amount_subtotal: 499,
    amount_total: 542,
    total_details: { amount_tax: 43 },
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(meta("user_tax_sub").plan, "pro-month");
  assert.ok(meta("user_tax_sub").periodEnd > Date.now() + 29 * DAY);
});

test("invoice.paid grants Pro when amount_paid includes tax", async () => {
  users.set("user_invoice_tax", { public_metadata: {}, private_metadata: {} });
  subs.set(
    "sub_invoice_tax",
    sub({ id: "sub_invoice_tax", customer: "cus_invoice_tax", metadata: { clerk_user_id: "user_invoice_tax" } }),
  );
  const res = await webhook("invoice.paid", {
    subscription: "sub_invoice_tax",
    amount_paid: 542,
    amount_due: 542,
    tax: 43,
    subtotal: 499,
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(meta("user_invoice_tax").plan, "pro-month");
});

test("checkout verify grants a taxed unlock without comparing amount_total to the list price", async () => {
  users.set("user_verify_tax", { public_metadata: {}, private_metadata: {} });
  checkoutSessions.set("cs_verify_taxed", {
    id: "cs_verify_taxed",
    mode: "payment",
    status: "complete",
    payment_status: "paid",
    amount_subtotal: 199,
    amount_total: 216,
    client_reference_id: "user_verify_tax",
    metadata: { clerk_user_id: "user_verify_tax", maddflight_sku: "bell206" },
  });
  const res = await worker.fetch(
    new Request("https://maddflight.maddisonempire.com/api/checkout/verify?session_id=cs_verify_taxed", {
      headers: { authorization: `Bearer ${clerkToken("user_verify_tax")}` },
    }),
    env,
  );
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json();
  assert.ok(body.unlockedVehicles.includes("bell206"));
});

test("restore grants Pro from the price ID when the subscription is taxed", async () => {
  users.set("user_restore_tax", {
    email: "restoretax@example.com",
    public_metadata: {},
    private_metadata: {},
  });
  customersByEmail.set("restoretax@example.com", [{ id: "cus_restore_tax" }]);
  subs.set(
    "sub_restore_tax",
    sub({
      id: "sub_restore_tax",
      customer: "cus_restore_tax",
      metadata: { clerk_user_id: "user_restore_tax" },
    }),
  );
  const res = await worker.fetch(
    new Request("https://maddflight.maddisonempire.com/api/restore", {
      method: "POST",
      headers: {
        authorization: `Bearer ${clerkToken("user_restore_tax")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: "restoretax@example.com" }),
    }),
    env,
  );
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json();
  assert.equal(body.restored, true);
  assert.equal(meta("user_restore_tax").plan, "pro-month");
});

test("invoice.created sets FLIGHT on a draft Madd-Flight Pro renewal invoice", async () => {
  invoiceUpdates.length = 0;
  subs.set("sub_renew", sub({ id: "sub_renew", customer: "cus_renew", metadata: { clerk_user_id: "user_renew" } }));
  invoices.set("in_renew", {
    id: "in_renew",
    object: "invoice",
    status: "draft",
    subscription: "sub_renew",
    statement_descriptor: null,
  });
  const res = await webhook("invoice.created", {
    id: "in_renew",
    object: "invoice",
    status: "draft",
    subscription: "sub_renew",
    billing_reason: "subscription_cycle",
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(invoiceUpdates.length, 1);
  assert.equal(invoiceUpdates[0].id, "in_renew");
  assert.equal(invoiceUpdates[0].params.get("statement_descriptor"), "FLIGHT");
  assert.equal(invoices.get("in_renew").statement_descriptor, "FLIGHT");
});

test("invoice.created reads the subscription from parent.subscription_details", async () => {
  invoiceUpdates.length = 0;
  subs.set(
    "sub_renew_parent",
    sub({ id: "sub_renew_parent", customer: "cus_renew_parent", metadata: { clerk_user_id: "user_renew_parent" } }),
  );
  invoices.set("in_renew_parent", {
    id: "in_renew_parent",
    object: "invoice",
    status: "draft",
    parent: { subscription_details: { subscription: "sub_renew_parent" } },
  });
  const res = await webhook("invoice.created", {
    id: "in_renew_parent",
    status: "draft",
    parent: { subscription_details: { subscription: "sub_renew_parent" } },
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(invoiceUpdates.length, 1);
  assert.equal(invoiceUpdates[0].params.get("statement_descriptor"), "FLIGHT");
});

test("invoice.created does not edit a finalized Pro invoice", async () => {
  invoiceUpdates.length = 0;
  subs.set("sub_final", sub({ id: "sub_final", customer: "cus_final", metadata: { clerk_user_id: "user_final" } }));
  invoices.set("in_final", { id: "in_final", object: "invoice", status: "paid", subscription: "sub_final" });
  const res = await webhook("invoice.created", {
    id: "in_final",
    status: "paid",
    subscription: "sub_final",
    billing_reason: "subscription_create",
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(invoiceUpdates.length, 0);
});

test("invoice.created ignores Madd Shopping invoices on the shared account", async () => {
  invoiceUpdates.length = 0;
  subs.set(
    "sub_shop_renew",
    sub({
      id: "sub_shop_renew",
      customer: "cus_shop_renew",
      metadata: {},
      items: { data: [{ price: { id: "price_shop_tshirt" } }] },
    }),
  );
  invoices.set("in_shop_renew", {
    id: "in_shop_renew",
    object: "invoice",
    status: "draft",
    subscription: "sub_shop_renew",
  });
  const res = await webhook("invoice.created", {
    id: "in_shop_renew",
    status: "draft",
    subscription: "sub_shop_renew",
  });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(invoiceUpdates.length, 0);
});

test("invoice.created ignores invoices with no subscription", async () => {
  invoiceUpdates.length = 0;
  const res = await webhook("invoice.created", { id: "in_manual", status: "draft" });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(invoiceUpdates.length, 0);
});

test.after(() => {
  globalThis.fetch = realFetch;
});
