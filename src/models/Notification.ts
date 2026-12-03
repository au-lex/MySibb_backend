import { Schema, model, Types } from "mongoose";

export type NotificationType = "tool" | "billing" | "promo" | "system";

export interface INotification {
  user: Types.ObjectId;
  type: NotificationType;
  tool?: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    type: { type: String, enum: ["tool", "billing", "promo", "system"], required: true },
    tool: String,
    title: { type: String, required: true },
    body: { type: String, required: true },
    read: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

NotificationSchema.set("toJSON", {
  transform: (_d, ret: any) => {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export const NotificationModel = model<INotification>("Notification", NotificationSchema);
