import Stripe from "stripe";
import { HttpError } from "../middleware/errors";
import type { PlanId } from "./plans";

let client: Stripe | null = null;
export const stripe = () => {
  if (!client) {
    if (!process.env.STRIPE_SECRET_KEY) throw new HttpError(503, "Stripe is not configured");
    client = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return client;
};

const priceId = (plan: PlanId) =>
  plan === "monthly" ? process.env.STRIPE_PRICE_MONTHLY : process.env.STRIPE_PRICE_YEARLY;

export const stripeEnabled = () =>
  !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_MONTHLY && process.env.STRIPE_PRICE_YEARLY);

// Prices live in Stripe (single source of truth); cache lookups for 10 minutes.
const cache = new Map<string, { at: number; amount: number; currency: string }>();
export async function stripePrice(plan: PlanId) {
  const id = priceId(plan)!;
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < 600_000) return hit;
  const p = await stripe().prices.retrieve(id);
  const v = { at: Date.now(), amount: (p.unit_amount ?? 0) / 100, currency: p.currency.toUpperCase() };
  cache.set(id, v);
  return v;
}

export const createCheckoutSession = async (opts: {
  userId: string;
  email: string;
  customerId?: string;
  plan: PlanId;
}) => {
  const s = stripe();
  let customer = opts.customerId;
  if (!customer) {
    customer = (await s.customers.create({ email: opts.email, metadata: { userId: opts.userId } })).id;
  }
  const session = await s.checkout.sessions.create({
    mode: "subscription",
    customer,
    client_reference_id: opts.userId,
    line_items: [{ price: priceId(opts.plan)!, quantity: 1 }],
    allow_promotion_codes: true,
    success_url:
      process.env.STRIPE_SUCCESS_URL || "mysibb://billing/success?session_id={CHECKOUT_SESSION_ID}",
    cancel_url: process.env.STRIPE_CANCEL_URL || "mysibb://billing/cancel",
    metadata: { userId: opts.userId, plan: opts.plan },
    subscription_data: { metadata: { userId: opts.userId, plan: opts.plan } },
  });
  return { customer, session };
};
