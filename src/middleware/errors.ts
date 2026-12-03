import { NextFunction, Request, RequestHandler, Response } from "express";
import { ZodError } from "zod";
import multer from "multer";

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string, public extra?: object) {
    super(message);
  }
}

export const asyncHandler =
  (fn: (req: any, res: Response, next: NextFunction) => Promise<any>): RequestHandler =>
  (req, res, next) =>
    fn(req, res, next).catch(next);

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      success: false,
      message: err.issues[0]?.message || "Invalid request",
      errors: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ success: false, message: err.message });
  }
  if (err instanceof HttpError) {
    return res
      .status(err.status)
      .json({ success: false, message: err.message, code: err.code, ...(err.extra || {}) });
  }
  if (err?.name === "ValidationError") {
    return res.status(400).json({ success: false, message: err.message });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ success: false, message: "Already exists" });
  }
  console.error(err);
  res.status(500).json({ success: false, message: "Internal server error" });
}
