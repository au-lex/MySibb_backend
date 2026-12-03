import { Request, Response } from "express";
import Stripe from "stripe";
import { z } from "zod";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler, HttpError } from "../middleware/errors";
import { UserModel } from "../models/User";
import { TransactionModel } from "../models/Transaction";
import {
  formatPrice, listPlans, PLANS, paystackAmount, paystackCurrency, paystackEnabled, PlanId,
} from "../services/plans";
import { initializeTransaction, isValidSignature, newReference, verifyTransaction } from "../services/paystack";
import { createCheckoutSession, stripe, stripeEnabled } from "../services/stripe";
import { notify } from "../services/notify";

// =============================================================== Paystack (one-time per period)

/** Idempotently settles a Paystack reference and extends premium. */
async function settlePaystack(reference: string) {
  const tx = await TransactionModel.findOne({ reference, provider: "paystack" });
  if (!tx) throw new HttpError(404, "Unknown transaction");
  if (tx.status === "success") return tx;

  const ps = await verifyTransaction(reference);
  if (ps.status !== "success") {
    if (["failed", "abandoned", "reversed"].includes(ps.status)) {
      tx.status = "failed";
      await tx.save();
    }
    return tx;
  }
  if (ps.amount !== Math.round(tx.amount * 100) || ps.currency.toUpperCase() !== tx.currency) {
    console.error("Paystack amount/currency mismatch for", reference);
    tx.status = "failed";
    await tx.save();
    throw new HttpError(400, "Payment amount mismatch");
  }

  // Atomic claim so webhook + verify racing can't grant twice.
  const claimed = await TransactionModel.findOneAndUpdate(
    { reference, status: "pending" },
    { $set: { status: "success", paidAt: ps.paid_at ? new Date(ps.paid_at) : new Date() } },
    { new: true }
  );
  if (!claimed) return (await TransactionModel.findOne({ reference }))!;

  const user = await UserModel.findById(claimed.user);
  if (user) {
    const base = user.premiumUntil && user.premiumUntil.getTime() > Date.now() ? user.premiumUntil.getTime() : Date.now();
    user.premiumUntil = new Date(base + PLANS[claimed.plan].days * 86400000);
    user.billingProvider = "paystack";
    await user.save();
    void notify({
      user: user._id,
      type: "billing",
      title: "Welcome to Premium",
      body: `Your ${PLANS[claimed.plan].name.toLowerCase()} plan is active.`,
    });
  }
  return claimed;
}

export const paystackWebhook = async (req: Request, res: Response) => {
  const raw = req.body as Buffer;
  if (!Buffer.isBuffer(raw) || !isValidSignature(raw, req.headers["x-paystack-signature"] as string)) {
    return res.sendStatus(401);
  }
  res.sendStatus(200);
  try {
    const evt = JSON.parse(raw.toString("utf8"));
    if (evt.event === "charge.success" && evt.data?.reference) await settlePaystack(evt.data.reference);
  } catch (e: any) {
    console.error("Paystack webhook failed:", e?.message);
  }
};

// =============================================================== Stripe (auto-renewing)

const customerIdOf = (c: string | Stripe.Customer | Stripe.DeletedCustomer | null) =>
  !c ? undefined : typeof c === "string" ? c : c.id;

/** Records a paid invoice and moves premiumUntil to the end of the paid period. Idempotent. */
async function applyStripeInvoice(invoice: Stripe.Invoice) {
  if (invoice.status !== "paid") return;
  const customerId = customerIdOf(invoice.customer);
  const user = customerId ? await UserModel.findOne({ stripeCustomerId: customerId }) : null;
  if (!user) return console.error("Stripe invoice for unknown customer", customerId);

  const line = invoice.lines?.data?.[0];
  const end = line?.period?.end;
  const start = line?.period?.start;
  if (!end || !start) return;
  const plan: PlanId = (end - start) / 86400 > 200 ? "yearly" : "monthly";

  let created = true;
  try {
    await TransactionModel.create({
      user: user._id,
      provider: "stripe",
      reference: invoice.id,
      plan,
      description: `Premium - ${PLANS[plan].name}`,
      amount: invoice.amount_paid / 100,
      currency: invoice.currency.toUpperCase(),
      status: "success",
      paidAt: new Date(),
    });
  } catch (e: any) {
    if (e.code !== 11000) throw e;
    created = false;
  }

  const until = new Date(end * 1000);
  if (!user.premiumUntil || until > user.premiumUntil) user.premiumUntil = until;
  user.billingProvider = "stripe";
  await user.save();

  if (created) {
    void notify({
      user: user._id,
      type: "billing",
      title: "Premium is active",
      body: `Your ${PLANS[plan].name.toLowerCase()} plan is active until ${until.toDateString()}.`,
    });
  }
}

async function handleStripeEvent(evt: Stripe.Event) {
  switch (evt.type) {
    case "checkout.session.completed": {
      const s = evt.data.object as Stripe.Checkout.Session;
      const userId = s.client_reference_id || s.metadata?.userId;
      if (userId && s.subscription) {
        await UserModel.updateOne(
          { _id: userId },
          {
            $set: {
              stripeCustomerId: customerIdOf(s.customer),
              stripeSubscriptionId: typeof s.subscription === "string" ? s.subscription : s.subscription.id,
              billingProvider: "stripe",
              cancelAtPeriodEnd: false,
            },
          }
        );
      }
      break;
    }
    case "invoice.paid":
      await applyStripeInvoice(evt.data.object as Stripe.Invoice);
      break;
    case "customer.subscription.updated": {
      const sub = evt.data.object as Stripe.Subscription;
      await UserModel.updateOne(
        { stripeCustomerId: customerIdOf(sub.customer) },
        { $set: { stripeSubscriptionId: sub.id, cancelAtPeriodEnd: sub.cancel_at_period_end } }
      );
      break;
    }
    case "customer.subscription.deleted": {
      const sub = evt.data.object as Stripe.Subscription;
      const user = await UserModel.findOne({ stripeCustomerId: customerIdOf(sub.customer) });
      if (user && user.stripeSubscriptionId === sub.id) {
        user.stripeSubscriptionId = undefined;
        user.cancelAtPeriodEnd = false;
        if (user.billingProvider === "stripe") user.premiumUntil = new Date(); // access ends with the subscription
        await user.save();
        void notify({ user: user._id, type: "billing", title: "Premium ended", body: "Your subscription has ended." });
      }
      break;
    }
    default:
      break;
  }
}

/** Mounted with express.raw() BEFORE express.json(). */
export const stripeWebhook = async (req: Request, res: Response) => {
  let evt: Stripe.Event;
  try {
    evt = stripe().webhooks.constructEvent(
      req.body as Buffer,
      req.headers["stripe-signature"] as string,
      process.env.STRIPE_WEBHOOK_SECRET as string
    );
  } catch {
    return res.sendStatus(400);
  }
  try {
    await handleStripeEvent(evt);
    res.sendStatus(200);
  } catch (e: any) {
    console.error("Stripe webhook failed:", e?.message);
    res.sendStatus(500); // Stripe retries; handlers are idempotent
  }
};

// =============================================================== Shared endpoints

export const plans = asyncHandler(async (_req: Request, res: Response) => {
  const providers = [stripeEnabled() && "stripe", paystackEnabled() && "paystack"].filter(Boolean);
  res.json({ success: true, providers, data: await listPlans() });
});

export const subscription = asyncHandler(async (req: AuthRequest, res: Response) => {
  const u = req.user;
  const premium = u.isPremium();
  res.json({
    success: true,
    data: {
      plan: premium ? "premium" : "free",
      isPremium: premium,
      premiumUntil: u.premiumUntil ?? null,
      provider: premium ? u.billingProvider ?? null : null,
      autoRenews: premium && u.billingProvider === "stripe" && !!u.stripeSubscriptionId && !u.cancelAtPeriodEnd,
      cancelAtPeriodEnd: !!u.cancelAtPeriodEnd,
    },
  });
});

export const subscribe = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { plan, provider } = z
    .object({ plan: z.enum(["monthly", "yearly"]), provider: z.enum(["stripe", "paystack"]).default("stripe") })
    .parse(req.body);
  const user = req.user;

  if (provider === "stripe") {
    if (!stripeEnabled()) throw new HttpError(503, "Card payments are not available right now");
    if (user.stripeSubscriptionId && user.isPremium()) {
      throw new HttpError(409, "You already have an active subscription. Manage it from billing settings.", "ALREADY_SUBSCRIBED");
    }
    const { customer, session } = await createCheckoutSession({
      userId: req.userId,
      email: user.email,
      customerId: user.stripeCustomerId,
      plan,
    }).catch((e) => {
      console.error("Stripe checkout failed:", e?.message);
      throw new HttpError(502, "Could not start payment. Try again.");
    });
    if (customer !== user.stripeCustomerId) {
      user.stripeCustomerId = customer;
      await user.save();
    }
    return res.status(201).json({
      success: true,
      data: { provider, url: session.url, reference: session.id },
    });
  }

  if (!paystackEnabled()) throw new HttpError(503, "Paystack is not available right now");
  const amount = paystackAmount(plan);
  const reference = newReference();
  await TransactionModel.create({
    user: req.userId,
    provider: "paystack",
    reference,
    plan,
    description: `Premium - ${PLANS[plan].name}`,
    amount,
    currency: paystackCurrency(),
  });
  const init = await initializeTransaction({
    email: user.email,
    amount,
    currency: paystackCurrency(),
    reference,
    callbackUrl: process.env.PAYSTACK_CALLBACK_URL,
    metadata: { userId: req.userId, plan },
  }).catch((e) => {
    console.error("Paystack init failed:", e?.response?.data || e.message);
    throw new HttpError(502, "Could not start payment. Try again.");
  });
  res.status(201).json({ success: true, data: { provider, url: init.authorization_url, reference } });
});

/** Call after the user returns from checkout. Reference = Stripe session id (cs_...) or Paystack reference. */
export const verify = asyncHandler(async (req: AuthRequest, res: Response) => {
  const ref = req.params.reference;
  let status = "pending";

  if (ref.startsWith("cs_")) {
    const session = await stripe()
      .checkout.sessions.retrieve(ref, { expand: ["subscription.latest_invoice"] })
      .catch(() => {
        throw new HttpError(404, "Checkout session not found");
      });
    if (session.client_reference_id !== req.userId) throw new HttpError(404, "Checkout session not found");
    if (session.payment_status === "paid" || session.status === "complete") {
      const sub = session.subscription as Stripe.Subscription | null;
      await UserModel.updateOne(
        { _id: req.userId },
        { $set: { stripeCustomerId: customerIdOf(session.customer), stripeSubscriptionId: sub?.id, billingProvider: "stripe" } }
      );
      const inv = sub?.latest_invoice as Stripe.Invoice | null;
      if (inv && typeof inv !== "string") await applyStripeInvoice(inv);
      status = "success";
    }
  } else {
    const owned = await TransactionModel.findOne({ reference: ref, user: req.userId, provider: "paystack" });
    if (!owned) throw new HttpError(404, "Transaction not found");
    const tx = await settlePaystack(ref).catch((e) => {
      if (e instanceof HttpError) throw e;
      console.error("Paystack verify failed:", e?.response?.data || e.message);
      throw new HttpError(502, "Could not verify payment. Try again.");
    });
    status = tx.status;
  }

  const user = await UserModel.findById(req.userId);
  res.json({ success: true, data: { status, isPremium: !!user?.isPremium(), premiumUntil: user?.premiumUntil ?? null } });
});

/** Stripe only: cancel at period end (access continues until premiumUntil). */
export const cancel = asyncHandler(async (req: AuthRequest, res: Response) => {
  const u = req.user;
  if (!u.stripeSubscriptionId) {
    throw new HttpError(400, "No auto-renewing subscription to cancel. Paystack plans simply expire at the end of the period.");
  }
  await stripe().subscriptions.update(u.stripeSubscriptionId, { cancel_at_period_end: true });
  u.cancelAtPeriodEnd = true;
  await u.save();
  res.json({ success: true, message: "Subscription will end at the close of the current period", data: { premiumUntil: u.premiumUntil } });
});

export const resume = asyncHandler(async (req: AuthRequest, res: Response) => {
  const u = req.user;
  if (!u.stripeSubscriptionId) throw new HttpError(400, "No subscription to resume");
  await stripe().subscriptions.update(u.stripeSubscriptionId, { cancel_at_period_end: false });
  u.cancelAtPeriodEnd = false;
  await u.save();
  res.json({ success: true, message: "Subscription resumed" });
});

/** Stripe customer portal: update card, switch plan, download invoices. */
export const portal = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.user.stripeCustomerId) throw new HttpError(400, "No card subscription found");
  const s = await stripe().billingPortal.sessions.create({
    customer: req.user.stripeCustomerId,
    return_url: process.env.STRIPE_PORTAL_RETURN_URL || "mysibb://billing/return",
  });
  res.json({ success: true, data: { url: s.url } });
});

export const invoices = asyncHandler(async (req: AuthRequest, res: Response) => {
  const rows = await TransactionModel.find({ user: req.userId, status: "success" }).sort({ paidAt: -1 }).limit(50);
  res.json({
    success: true,
    data: rows.map((t) => ({
      id: t.id,
      provider: t.provider,
      reference: t.reference,
      description: t.description,
      date: t.paidAt ?? t.createdAt,
      amount: t.amount,
      currency: t.currency,
      price: formatPrice(t.amount, t.currency),
    })),
  });
});
