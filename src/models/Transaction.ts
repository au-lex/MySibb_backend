import { Schema, model, Types } from "mongoose";

export interface ITransaction {
  user: Types.ObjectId;
  provider: "stripe" | "paystack";
  reference: string;
  plan: "monthly" | "yearly";
  description: string;
  amount: number;
  currency: string;
  status: "pending" | "success" | "failed";
  paidAt?: Date;
  createdAt: Date;
}

const TransactionSchema = new Schema<ITransaction>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    provider: { type: String, enum: ["stripe", "paystack"], required: true },
    reference: { type: String, required: true, unique: true },
    plan: { type: String, enum: ["monthly", "yearly"], required: true },
    description: { type: String, required: true },
    amount: { type: Number, required: true },
    currency: { type: String, required: true },
    status: { type: String, enum: ["pending", "success", "failed"], default: "pending" },
    paidAt: Date,
  },
  { timestamps: true }
);

TransactionSchema.set("toJSON", {
  transform: (_d, ret: any) => {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    delete ret.user;
    return ret;
  },
});

export const TransactionModel = model<ITransaction>("Transaction", TransactionSchema);
