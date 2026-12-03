import { Types } from "mongoose";
import { NotificationModel, NotificationType } from "../models/Notification";

export const notify = async (p: {
  user: Types.ObjectId | string;
  type: NotificationType;
  title: string;
  body: string;
  tool?: string;
}) => {
  try {
    await NotificationModel.create(p);
  } catch (err) {
    console.error("notify failed:", err);
  }
};
