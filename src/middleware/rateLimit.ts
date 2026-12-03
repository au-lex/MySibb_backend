import rateLimit from "express-rate-limit";

const base = { standardHeaders: true, legacyHeaders: false };

export const authLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 30,
  message: { success: false, message: "Too many attempts. Try again later." },
});

export const otpLimiter = rateLimit({
  ...base,
  windowMs: 10 * 60 * 1000,
  limit: 8,
  message: { success: false, message: "Too many code requests. Try again later." },
});

export const toolLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: 20,
  message: { success: false, message: "Slow down a little." },
});
