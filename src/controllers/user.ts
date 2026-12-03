import { Response } from "express";
import { z } from "zod";
import { UserModel } from "../models/User";
import { NotificationModel } from "../models/Notification";
import { HistoryModel } from "../models/History";
import { FeedbackModel } from "../models/Feedback";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler, HttpError } from "../middleware/errors";
import { uploadBufferToCloudinary } from "../services/cloudinaryUpload";
import { usageOf } from "../services/quota";

export const getMe = asyncHandler(async (req: AuthRequest, res: Response) => {
  res.json({ success: true, data: req.user, usage: usageOf(req.user) });
});

export const updateProfile = asyncHandler(async (req: AuthRequest, res: Response) => {
  const body = z
    .object({
      name: z.string().trim().min(2, "Name is too short").max(80).optional(),
      phone: z
        .string()
        .trim()
        .regex(/^\+?[0-9\s\-()]{7,20}$/, "Enter a valid phone number")
        .or(z.literal(""))
        .optional(),
    })
    .refine((b) => Object.keys(b).length > 0, "No valid profile fields provided")
    .parse(req.body);

  const user = await UserModel.findByIdAndUpdate(req.userId, { $set: body }, { new: true, runValidators: true });
  res.json({ success: true, data: user });
});

export const updateAvatar = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.file) throw new HttpError(400, "Attach an image in the 'avatar' field");
  const url = await uploadBufferToCloudinary(req.file.buffer, "mysibb/avatars");
  const user = await UserModel.findByIdAndUpdate(req.userId, { $set: { avatarUrl: url } }, { new: true });
  res.json({ success: true, data: user });
});

export const updateSecurity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const body = z
    .object({ rememberMe: z.boolean().optional(), faceId: z.boolean().optional(), biometricId: z.boolean().optional() })
    .refine((b) => Object.keys(b).length > 0, "Provide at least one of rememberMe, faceId, biometricId")
    .parse(req.body);

  const $set: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(body)) if (v !== undefined) $set[`security.${k}`] = v;
  const user = await UserModel.findByIdAndUpdate(req.userId, { $set }, { new: true });
  res.json({ success: true, data: user!.security });
});

export const updatePreferences = asyncHandler(async (req: AuthRequest, res: Response) => {
  const body = z.object({ themeMode: z.enum(["system", "light", "dark"]) }).parse(req.body);
  const user = await UserModel.findByIdAndUpdate(
    req.userId,
    { $set: { "preferences.themeMode": body.themeMode } },
    { new: true }
  );
  res.json({ success: true, data: user!.preferences });
});

export const changePassword = asyncHandler(async (req: AuthRequest, res: Response) => {
  const body = z
    .object({ currentPassword: z.string().min(1, "Current password is required"), newPassword: z.string().min(8, "New password must be at least 8 characters").max(128) })
    .parse(req.body);

  const user = await UserModel.findById(req.userId).select("+password");
  if (!user || !(await user.comparePassword(body.currentPassword))) {
    throw new HttpError(401, "Current password is incorrect");
  }
  if (body.currentPassword === body.newPassword) throw new HttpError(400, "New password must be different");
  user.password = body.newPassword;
  await user.save();
  res.json({ success: true, message: "Password changed" });
});

export const deleteAccount = asyncHandler(async (req: AuthRequest, res: Response) => {
  const body = z.object({ password: z.string().min(1, "Password is required") }).parse(req.body);
  const user = await UserModel.findById(req.userId).select("+password");
  if (!user || !(await user.comparePassword(body.password))) throw new HttpError(401, "Incorrect password");

  await Promise.all([
    NotificationModel.deleteMany({ user: user._id }),
    HistoryModel.deleteMany({ user: user._id }),
    FeedbackModel.deleteMany({ user: user._id }),
  ]);
  await user.deleteOne();
  res.json({ success: true, message: "Account deleted" });
});
