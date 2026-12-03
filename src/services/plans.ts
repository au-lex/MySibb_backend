import { stripePrice, stripeEnabled } from "./stripe";

export type PlanId = "monthly" | "yearly";
export type Provider = "stripe" | "paystack";

const SYMBOLS: Record<string, string> = { USD: "$", NGN: "₦", GHS: "GH₵", ZAR: "R", KES: "KSh", EUR: "€", GBP: "£" };

export const formatPrice = (amount: number, cur: string) =>
  `${SYMBOLS[cur.toUpperCase()] ?? cur.toUpperCase() + " "}${amount.toFixed(2)}`;

export const PLANS: Record<PlanId, { id: PlanId; name: string; period: string; days: number; badge?: string }> = {
  monthly: { id: "monthly", name: "Monthly", period: "/month", days: 30 },
  yearly: { id: "yearly", name: "Yearly", period: "/year", days: 365, badge: "Save 33%" },
};

export const paystackEnabled = () => !!process.env.PAYSTACK_SECRET_KEY;
export const paystackCurrency = () => (process.env.PAYSTACK_CURRENCY || "NGN").toUpperCase();
export const paystackAmount = (id: PlanId) =>
  Number(id === "monthly" ? process.env.PAYSTACK_AMOUNT_MONTHLY || 7500 : process.env.PAYSTACK_AMOUNT_YEARLY || 60000);

export const FREE_DAILY_LIMIT = () => Number(process.env.FREE_DAILY_LIMIT || 5);

export async function listPlans() {
  const out = [];
  for (const id of Object.keys(PLANS) as PlanId[]) {
    const prices: Partial<Record<Provider, { amount: number; currency: string; price: string }>> = {};
    if (stripeEnabled()) {
      const p = await stripePrice(id);
      prices.stripe = { amount: p.amount, currency: p.currency, price: formatPrice(p.amount, p.currency) };
    }
    if (paystackEnabled()) {
      const amount = paystackAmount(id);
      prices.paystack = { amount, currency: paystackCurrency(), price: formatPrice(amount, paystackCurrency()) };
    }
    const first = prices.stripe ?? prices.paystack;
    out.push({ ...PLANS[id], prices, price: first?.price ?? "" });
  }
  return out;
}
