import { IUser, UserModel } from "../models/User";
import { HttpError } from "../middleware/errors";
import { FREE_DAILY_LIMIT } from "./plans";

const today = () => new Date().toISOString().slice(0, 10);

export const usageOf = (user: IUser) => {
  const premium = user.isPremium();
  const used = user.usage?.date === today() ? user.usage.count : 0;
  const limit = FREE_DAILY_LIMIT();
  return {
    isPremium: premium,
    limit: premium ? null : limit,
    used,
    remaining: premium ? null : Math.max(limit - used, 0),
  };
};

export const assertQuota = (user: IUser) => {
  const u = usageOf(user);
  if (!u.isPremium && u.remaining! <= 0) {
    throw new HttpError(402, "Daily free limit reached. Upgrade to Premium for unlimited use.", "LIMIT_REACHED", {
      usage: u,
    });
  }
};

export const consumeQuota = async (user: IUser) => {
  if (user.isPremium()) return;
  const d = today();
  await UserModel.updateOne({ _id: user._id, "usage.date": { $ne: d } }, { $set: { usage: { date: d, count: 0 } } });
  await UserModel.updateOne({ _id: user._id }, { $inc: { "usage.count": 1 } });
};
