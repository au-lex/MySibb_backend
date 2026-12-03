import crypto from "crypto";
import { Resend } from "resend";

let client: Resend | null = null;
const resend = () => {
  if (!client) {
    if (!process.env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not set");
    client = new Resend(process.env.RESEND_API_KEY);
  }
  return client;
};

export const generateOtp = () => crypto.randomInt(100000, 1000000).toString();

export const hashOtp = (otp: string) =>
  crypto.createHash("sha256").update(otp + process.env.JWT_SECRET).digest("hex");

export const otpMatches = (plain: string, hash?: string) => {
  if (!hash) return false;
  const a = Buffer.from(hashOtp(plain));
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const sendOtpEmail = async (to: string, otp: string, purpose: "verify" | "reset") => {
  const heading = purpose === "verify" ? "Verify your email" : "Reset your password";
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;color:#111827">
      <h2>${heading}</h2>
      <p>Use this code in the MySibb app. It expires in 10 minutes.</p>
      <div style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:24px 0">${otp}</div>
      <p style="color:#6B7280">If you didn't request this, you can ignore this email.</p>
    </div>`;
  const { error } = await resend().emails.send({
    from: process.env.RESEND_FROM_EMAIL || "MySibb <noreply@yourdomain.com>",
    to,
    subject: purpose === "verify" ? "Verify your MySibb account" : "Reset your MySibb password",
    html,
  });
  if (error) throw new Error(`Failed to send email: ${error.message}`);
};
