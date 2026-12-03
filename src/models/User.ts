import { Schema, model, Document } from "mongoose";
import bcrypt from "bcryptjs";

export interface IUser extends Document {
  name: string;
  email: string;
  password: string;
  isVerified: boolean;
  phone?: string;
  avatarUrl?: string;
  otp?: string;
  otpExpiry?: Date;
  resetOtp?: string;
  resetOtpExpiry?: Date;
  otpAttempts?: number;
  resetAttempts?: number;
  premiumUntil?: Date;
  billingProvider?: "stripe" | "paystack";
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  cancelAtPeriodEnd?: boolean;
  usage: { date: string; count: number };
  security: { rememberMe: boolean; faceId: boolean; biometricId: boolean };
  preferences: { themeMode: "system" | "light" | "dark" };
  isPremium(): boolean;
  comparePassword(candidate: string): Promise<boolean>;
}

const UserSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    password: { type: String, required: true, select: false },
    isVerified: { type: Boolean, default: false },
    phone: { type: String, trim: true },
    avatarUrl: String,
    otp: { type: String, select: false },
    otpExpiry: { type: Date, select: false },
    resetOtp: { type: String, select: false },
    resetOtpExpiry: { type: Date, select: false },
    otpAttempts: { type: Number, default: 0, select: false },
    resetAttempts: { type: Number, default: 0, select: false },
    premiumUntil: Date,
    billingProvider: { type: String, enum: ["stripe", "paystack"] },
    stripeCustomerId: { type: String, index: true, sparse: true },
    stripeSubscriptionId: String,
    cancelAtPeriodEnd: { type: Boolean, default: false },
    usage: {
      date: { type: String, default: "" },
      count: { type: Number, default: 0 },
    },
    security: {
      rememberMe: { type: Boolean, default: true },
      faceId: { type: Boolean, default: false },
      biometricId: { type: Boolean, default: false },
    },
    preferences: {
      themeMode: { type: String, enum: ["system", "light", "dark"], default: "system" },
    },
  },
  { timestamps: true }
);

UserSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  this.password = await bcrypt.hash(this.password, 10);
});

UserSchema.methods.comparePassword = function (candidate: string) {
  return bcrypt.compare(candidate, this.password);
};

UserSchema.methods.isPremium = function () {
  return !!this.premiumUntil && this.premiumUntil.getTime() > Date.now();
};

UserSchema.set("toJSON", {
  transform: (_doc, ret: any) => {
    ret.id = ret._id;
    ret.isPremium = !!ret.premiumUntil && new Date(ret.premiumUntil).getTime() > Date.now();
    delete ret._id;
    delete ret.password;
    delete ret.otp;
    delete ret.otpExpiry;
    delete ret.resetOtp;
    delete ret.resetOtpExpiry;
    delete ret.stripeCustomerId;
    delete ret.stripeSubscriptionId;
    delete ret.otpAttempts;
    delete ret.resetAttempts;
    delete ret.__v;
    return ret;
  },
});

export const UserModel = model<IUser>("User", UserSchema);
