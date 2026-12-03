import dotenv from "dotenv";
dotenv.config();

import express, { Request, Response } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { connectDB } from "./config/db";
import routes from "./routes";
import { paystackWebhook, stripeWebhook } from "./controllers/billing";
import { errorHandler } from "./middleware/errors";

for (const k of ["MONGO_URI", "JWT_SECRET"]) {
  if (!process.env[k]) {
    console.error(`Missing required env var: ${k}`);
    process.exit(1);
  }
}

const app = express();
const PORT = Number(process.env.PORT) || 3001;

app.set("trust proxy", 1); // behind nginx / VPS proxy so rate limits see real IPs
app.use(helmet());
app.use(cors()); // mobile app: no browser origin to restrict
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));

// Webhooks need the raw body for signature verification — keep before express.json()
app.post("/api/webhooks/paystack", express.raw({ type: "*/*", limit: "1mb" }), paystackWebhook);
app.post("/api/webhooks/stripe", express.raw({ type: "*/*", limit: "1mb" }), stripeWebhook);

app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req: Request, res: Response) => {
  res.json({ success: true, message: "MySibb API is running", timestamp: new Date().toISOString() });
});

app.use("/api", routes);

app.use((req: Request, res: Response) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
});
app.use(errorHandler);

(async () => {
  try {
    await connectDB();
    app.listen(PORT, () => console.log(`MySibb API listening on :${PORT}`));
  } catch (err) {
    console.error("Failed to start server:", err);
    process.exit(1);
  }
})();
