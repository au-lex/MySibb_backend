import { Response } from "express";
import { z } from "zod";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler } from "../middleware/errors";
import { FeedbackModel } from "../models/Feedback";

export const rate = asyncHandler(async (req: AuthRequest, res: Response) => {
  const b = z
    .object({ rating: z.number().int().min(1).max(5), message: z.string().trim().max(2000).optional() })
    .parse(req.body);
  await FeedbackModel.create({ user: req.userId, kind: "rating", ...b });
  res.status(201).json({ success: true, message: "Thanks for your feedback!" });
});

export const contact = asyncHandler(async (req: AuthRequest, res: Response) => {
  const b = z
    .object({ subject: z.string().trim().min(2).max(150), message: z.string().trim().min(5).max(4000) })
    .parse(req.body);
  await FeedbackModel.create({ user: req.userId, kind: "support", ...b });
  res.status(201).json({ success: true, message: "Message received. We'll get back to you by email." });
});
