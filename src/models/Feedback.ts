import { Schema, model } from "mongoose";

const FeedbackSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    kind: { type: String, enum: ["rating", "support"], required: true },
    rating: { type: Number, min: 1, max: 5 },
    subject: String,
    message: String,
  },
  { timestamps: true }
);

export const FeedbackModel = model("Feedback", FeedbackSchema);
