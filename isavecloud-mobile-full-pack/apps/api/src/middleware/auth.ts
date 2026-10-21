import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { pool } from "../db";

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req.headers.authorization;
    if (!auth?.startsWith("Bearer ")) return res.status(401).json({ error: "Missing token" });
    const decoded = jwt.verify(auth.replace("Bearer ", ""), process.env.JWT_SECRET!) as any;
    const result = await pool.query("SELECT * FROM users WHERE id=$1", [decoded.sub]);
    if (!result.rows[0]) return res.status(401).json({ error: "Invalid user" });
    (req as any).user = result.rows[0];
    next();
  } catch {
    res.status(401).json({ error: "Unauthorized" });
  }
}

export function requirePlan(...plans: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = (req as any).user;
    if (!user || !plans.includes(user.plan)) {
      return res.status(403).json({ error: "Upgrade required", allowedPlans: plans });
    }
    next();
  };
}
