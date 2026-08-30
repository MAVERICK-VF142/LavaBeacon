import { generateApiKey } from "./auth.js";

let stripe = null;
if (process.env.STRIPE_SECRET_KEY) {
  const { default: Stripe } = await import("stripe");
  stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
}

/**
 * Billing is entirely optional. Without STRIPE_SECRET_KEY and
 * STRIPE_PRICE_ID set, the checkout endpoint returns a clear
 * "not configured" response instead of crashing — self-hosters and
 * local dev shouldn't need a Stripe account just to run the API.
 */
export function billingConfigured() {
  return Boolean(stripe && process.env.STRIPE_PRICE_ID);
}

export async function createCheckoutSession({ email, successUrl, cancelUrl }) {
  if (!billingConfigured()) {
    const err = new Error("billing_not_configured");
    err.code = "billing_not_configured";
    throw err;
  }
  return stripe.checkout.sessions.create({
    mode: "subscription",
    customer_email: email,
    line_items: [{ price: process.env.STRIPE_PRICE_ID, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
  });
}

/** Verifies the raw request body against Stripe's signature header. */
export function verifyWebhookSignature(rawBody, signature) {
  if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) {
    const err = new Error("webhook_not_configured");
    err.code = "webhook_not_configured";
    throw err;
  }
  return stripe.webhooks.constructEvent(
    rawBody,
    signature,
    process.env.STRIPE_WEBHOOK_SECRET
  );
}

/**
 * Handles the one event that matters for an MVP: a completed checkout
 * mints a new API key for the paying customer. Extend this with
 * `customer.subscription.deleted` (revoke the key) and
 * `invoice.created` (report metered usage via
 * stripe.subscriptionItems.createUsageRecord) as the product grows.
 */
export async function handleWebhookEvent(event) {
  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    const { apiKey, record } = generateApiKey({
      ownerEmail: session.customer_email,
      plan: "paid",
      stripeSubscriptionItemId: session.subscription || null,
    });
    // TODO: email `apiKey` to the customer — it is only ever available
    // here, at creation time. Logging it is a placeholder for that.
    console.log(`[billing] issued API key for ${session.customer_email}`);
    return { handled: true, issuedApiKeyId: record.id };
  }
  return { handled: false, ignoredType: event.type };
}
