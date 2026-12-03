import { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { IUser, UserModel } from "../models/User";
import { asyncHandler, HttpError } from "../middleware/errors";
import { generateOtp, hashOtp, otpMatches, sendOtpEmail } from "../services/email";

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

const signToken = (id: string) =>
  jwt.sign({ id }, process.env.JWT_SECRET as string, { expiresIn: (process.env.JWT_EXPIRES_IN || "30d") as any });

const email = z.string().trim().toLowerCase().email("Enter a valid email address");
const password = z.string().min(8, "Password must be at least 8 characters").max(128);
const code = z.string().trim().regex(/^\d{6}$/, "Code must be 6 digits");

type Kind = "verify" | "reset";
const F = {
  verify: { hash: "otp", exp: "otpExpiry", tries: "otpAttempts" },
  reset: { hash: "resetOtp", exp: "resetOtpExpiry", tries: "resetAttempts" },
} as const;

async function issueCode(user: IUser, kind: Kind) {
  const otp = generateOtp();
  const f = F[kind];
  (user as any)[f.hash] = hashOtp(otp);
  (user as any)[f.exp] = new Date(Date.now() + OTP_TTL_MS);
  (user as any)[f.tries] = 0;
  await user.save();
  await sendOtpEmail(user.email, otp, kind);
}

/** Checks a code. Throws on failure. `consume` clears it on success. */
async function checkCode(user: IUser, kind: Kind, input: string, consume: boolean) {
  const f = F[kind];
  const hash = (user as any)[f.hash] as string | undefined;
  const exp = (user as any)[f.exp] as Date | undefined;
  if (!hash || !exp) throw new HttpError(400, "No pending code. Request a new one.");
  if (exp.getTime() < Date.now()) throw new HttpError(400, "Code has expired. Request a new one.");

  if (!otpMatches(input, hash)) {
    const tries = ((user as any)[f.tries] ?? 0) + 1;
    (user as any)[f.tries] = tries;
    if (tries >= MAX_ATTEMPTS) {
      (user as any)[f.hash] = undefined;
      (user as any)[f.exp] = undefined;
    }
    await user.save();
    throw new HttpError(
      400,
      tries >= MAX_ATTEMPTS ? "Too many wrong attempts. Request a new code." : "Invalid code"
    );
  }
  if (consume) {
    (user as any)[f.hash] = undefined;
    (user as any)[f.exp] = undefined;
    (user as any)[f.tries] = 0;
  }
}

const SELECT_CODES = "+otp +otpExpiry +otpAttempts +resetOtp +resetOtpExpiry +resetAttempts";

export const signup = asyncHandler(async (req: Request, res: Response) => {
  const body = z.object({ name: z.string().trim().min(2, "Name is too short").max(80), email, password }).parse(req.body);

  const existing = await UserModel.findOne({ email: body.email }).select(SELECT_CODES);
  if (existing?.isVerified) throw new HttpError(409, "Email already registered");

  // Unverified account re-signing up: refresh details and resend the code.
  const user = existing ?? new UserModel({ email: body.email });
  user.name = body.name;
  user.password = body.password;
  await issueCode(user, "verify");

  res.status(201).json({
    success: true,
    message: "Signup successful. Check your email for the verification code.",
    data: { id: user._id, email: user.email },
  });
});

export const verifyOtp = asyncHandler(async (req: Request, res: Response) => {
  const body = z.object({ email, otp: code }).parse(req.body);
  const user = await UserModel.findOne({ email: body.email }).select(SELECT_CODES);
  if (!user) throw new HttpError(400, "Invalid code");
  if (user.isVerified) throw new HttpError(400, "Account already verified");

  await checkCode(user, "verify", body.otp, true);
  user.isVerified = true;
  await user.save();

  res.json({ success: true, message: "Account verified", token: signToken(user.id), data: user });
});

export const resendOtp = asyncHandler(async (req: Request, res: Response) => {
  const body = z.object({ email }).parse(req.body);
  const user = await UserModel.findOne({ email: body.email }).select(SELECT_CODES);
  if (user && !user.isVerified) await issueCode(user, "verify");
  res.json({ success: true, message: "If the account exists, a new code has been sent." });
});

export const login = asyncHandler(async (req: Request, res: Response) => {
  const body = z.object({ email, password: z.string().min(1, "Password is required") }).parse(req.body);
  const user = await UserModel.findOne({ email: body.email }).select("+password");
  if (!user || !(await user.comparePassword(body.password))) {
    throw new HttpError(401, "Invalid email or password");
  }
  if (!user.isVerified) {
    throw new HttpError(403, "Account not verified. Please verify your email first.", "NOT_VERIFIED");
  }
  res.json({ success: true, token: signToken(user.id), data: user });
});

export const forgotPassword = asyncHandler(async (req: Request, res: Response) => {
  const body = z.object({ email }).parse(req.body);
  const user = await UserModel.findOne({ email: body.email }).select(SELECT_CODES);
  if (user?.isVerified) await issueCode(user, "reset");
  res.json({ success: true, message: "If that email is registered, a reset code has been sent." });
});

export const resendResetOtp = forgotPassword;

/** For the OTP screen: validates the reset code without consuming it. */
export const verifyResetOtp = asyncHandler(async (req: Request, res: Response) => {
  const body = z.object({ email, otp: code }).parse(req.body);
  const user = await UserModel.findOne({ email: body.email }).select(SELECT_CODES);
  if (!user) throw new HttpError(400, "Invalid code");
  await checkCode(user, "reset", body.otp, false);
  res.json({ success: true, message: "Code verified" });
});

export const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  const body = z.object({ email, otp: code, newPassword: password }).parse(req.body);
  const user = await UserModel.findOne({ email: body.email }).select(SELECT_CODES);
  if (!user) throw new HttpError(400, "Invalid or expired reset request");
  await checkCode(user, "reset", body.otp, true);
  user.password = body.newPassword;
  await user.save();
  res.json({ success: true, message: "Password reset successful" });
});
