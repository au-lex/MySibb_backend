import { Schema, model, Types } from "mongoose";

export const TOOLS = ["plagiarism", "paraphrase", "grammar", "essay", "poem", "summarize", "aicheck", "snap"] as const;
export type ToolKey = (typeof TOOLS)[number];

export interface IHistory {
  user: Types.ObjectId;
  tool: ToolKey;
  title: string;
  output: string;
  createdAt: Date;
}

const HistorySchema = new Schema<IHistory>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    tool: { type: String, enum: TOOLS, required: true, index: true },
    title: { type: String, required: true },
    output: { type: String, required: true },
  },
  { timestamps: true }
);
HistorySchema.index({ user: 1, tool: 1, createdAt: -1 });

HistorySchema.set("toJSON", {
  transform: (_d, ret: any) => {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    delete ret.user;
    return ret;
  },
});

export const HistoryModel = model<IHistory>("History", HistorySchema);