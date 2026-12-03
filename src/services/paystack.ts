import axios from "axios";
import crypto from "crypto";

const client = () =>
  axios.create({
    baseURL: "https://api.paystack.co",
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, "Content-Type": "application/json" },
    timeout: 20000,
  });

export interface PaystackVerify {
  status: string;
  reference: string;
  amount: number;
  currency: string;
  paid_at: string | null;
  metadata: Record<string, any> | null;
}

export const initializeTransaction = async (p: {
  email: string;
  amount: number; // major units
  currency: string;
  reference: string;
  callbackUrl?: string;
  metadata?: Record<string, any>;
}) => {
  const { data } = await client().post("/transaction/initialize", {
    email: p.email,
    amount: Math.round(p.amount * 100),
    currency: p.currency,
    reference: p.reference,
    callback_url: p.callbackUrl,
    metadata: p.metadata,
  });
  if (!data.status) throw new Error(data.message || "Paystack initialize failed");
  return data.data as { authorization_url: string; access_code: string; reference: string };
};

export const verifyTransaction = async (reference: string) => {
  const { data } = await client().get(`/transaction/verify/${encodeURIComponent(reference)}`);
  if (!data.status) throw new Error(data.message || "Paystack verify failed");
  return data.data as PaystackVerify;
};

export const isValidSignature = (raw: Buffer, signature?: string) => {
  if (!signature) return false;
  const hash = crypto.createHmac("sha512", process.env.PAYSTACK_SECRET_KEY as string).update(raw).digest("hex");
  const a = Buffer.from(hash);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const newReference = () => `sibb_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
