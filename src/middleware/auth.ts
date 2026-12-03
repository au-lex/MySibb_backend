import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { UserModel, IUser } from "../models/User";

export interface AuthRequest extends Request {
  userId: string;
  user: IUser;
}

export const protect = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return res.status(401).json({ success: false, message: "Not authenticated" });
    }
    const decoded = jwt.verify(header.split(" ")[1], process.env.JWT_SECRET as string) as { id: string };
    const user = await UserModel.findById(decoded.id);
    if (!user) return res.status(401).json({ success: false, message: "User no longer exists" });
    (req as AuthRequest).userId = decoded.id;
    (req as AuthRequest).user = user;
    next();
  } catch {
    return res.status(401).json({ success: false, message: "Invalid or expired token" });
  }
};
