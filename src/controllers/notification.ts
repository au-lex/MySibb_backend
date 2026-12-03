import { Response } from "express";
import { Types } from "mongoose";
import { NotificationModel } from "../models/Notification";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler, HttpError } from "../middleware/errors";

const validId = (id: string) => {
  if (!Types.ObjectId.isValid(id)) throw new HttpError(400, "Invalid notification id");
};

export const list = asyncHandler(async (req: AuthRequest, res: Response) => {
  const page = Math.max(parseInt(String(req.query.page), 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(String(req.query.limit), 10) || 20, 1), 100);
  const filter: Record<string, any> = { user: req.userId };
  if (req.query.unreadOnly === "true") filter.read = false;

  const [data, total, unreadCount] = await Promise.all([
    NotificationModel.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    NotificationModel.countDocuments(filter),
    NotificationModel.countDocuments({ user: req.userId, read: false }),
  ]);
  res.json({ success: true, data, unreadCount, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
});

export const markRead = asyncHandler(async (req: AuthRequest, res: Response) => {
  validId(req.params.id);
  const n = await NotificationModel.findOneAndUpdate({ _id: req.params.id, user: req.userId }, { read: true }, { new: true });
  if (!n) throw new HttpError(404, "Notification not found");
  res.json({ success: true, data: n });
});

export const markAllRead = asyncHandler(async (req: AuthRequest, res: Response) => {
  await NotificationModel.updateMany({ user: req.userId, read: false }, { read: true });
  res.json({ success: true, message: "All notifications marked as read" });
});

export const remove = asyncHandler(async (req: AuthRequest, res: Response) => {
  validId(req.params.id);
  const n = await NotificationModel.findOneAndDelete({ _id: req.params.id, user: req.userId });
  if (!n) throw new HttpError(404, "Notification not found");
  res.json({ success: true, message: "Notification deleted" });
});

export const clearAll = asyncHandler(async (req: AuthRequest, res: Response) => {
  await NotificationModel.deleteMany({ user: req.userId });
  res.json({ success: true, message: "All notifications cleared" });
});
