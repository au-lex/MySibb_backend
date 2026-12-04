import { Router } from "express";
import { protect } from "../middleware/auth";
import { documentUpload, imageUpload } from "../middleware/upload";
import { authLimiter, otpLimiter, toolLimiter } from "../middleware/rateLimit";
import * as auth from "../controllers/auth";
import * as user from "../controllers/user";
import * as notif from "../controllers/notification";
import * as tools from "../controllers/tools";
import * as billing from "../controllers/billing";
import * as support from "../controllers/support";

const r = Router();

// ---- Auth (public)
r.post("/auth/signup", authLimiter, auth.signup);
r.post("/auth/verify-otp", authLimiter, auth.verifyOtp);
r.post("/auth/resend-otp", otpLimiter, auth.resendOtp);
r.post("/auth/login", authLimiter, auth.login);
r.post("/auth/forgot-password", otpLimiter, auth.forgotPassword);
r.post("/auth/resend-reset-otp", otpLimiter, auth.resendResetOtp);
r.post("/auth/verify-reset-otp", authLimiter, auth.verifyResetOtp);
r.post("/auth/reset-password", authLimiter, auth.resetPassword);

// ---- Billing (plans are public)
r.get("/billing/plans", billing.plans);

// ---- Everything below needs a token
r.use(protect);

r.get("/users/me", user.getMe);
r.patch("/users/me", user.updateProfile);
r.put("/users/me/avatar", imageUpload.single("avatar"), user.updateAvatar);
r.patch("/users/me/security", user.updateSecurity);
r.patch("/users/me/preferences", user.updatePreferences);
r.post("/users/me/change-password", user.changePassword);
r.delete("/users/me", user.deleteAccount);

r.get("/notifications", notif.list);
r.patch("/notifications/read-all", notif.markAllRead);
r.delete("/notifications", notif.clearAll);
r.patch("/notifications/:id/read", notif.markRead);
r.delete("/notifications/:id", notif.remove);

// Every text tool takes either JSON ({ text }) or multipart with an optional "file" (pdf, docx, txt).
const file = documentUpload.single("file");
r.post("/tools/extract", toolLimiter, file, tools.extractFile);
r.post("/tools/plagiarism", toolLimiter, file, tools.doPlagiarism);
r.post("/tools/ai-check", toolLimiter, file, tools.doAiCheck);
r.post("/tools/paraphrase", toolLimiter, file, tools.doParaphrase);
r.post("/tools/grammar", toolLimiter, file, tools.doGrammar);
r.post("/tools/essay", toolLimiter, file, tools.doEssay);
r.post("/tools/poem", toolLimiter, file, tools.doPoem);
r.post("/tools/summarize", toolLimiter, file, tools.doSummarize);
r.post("/tools/snap/solve", toolLimiter, imageUpload.single("image"), tools.snapSolve);
r.post("/tools/snap/chat", toolLimiter, tools.snapChat);

r.get("/history/:tool", tools.listHistory);
r.delete("/history/:tool", tools.clearHistory);
r.delete("/history/:tool/:id", tools.deleteHistoryItem);

r.get("/billing/subscription", billing.subscription);
r.post("/billing/subscribe", billing.subscribe);
r.post("/billing/cancel", billing.cancel);
r.post("/billing/resume", billing.resume);
r.post("/billing/portal", billing.portal);
r.get("/billing/verify/:reference", billing.verify);
r.get("/billing/invoices", billing.invoices);

r.post("/support/rate", support.rate);
r.post("/support/contact", support.contact);

export default r;