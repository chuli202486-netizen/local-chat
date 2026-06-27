import jwt from "jsonwebtoken";
import { readDb, publicUser } from "./store.js";

const JWT_SECRET = process.env.JWT_SECRET || "local-chat-dev-secret-change-me";

export function signToken(user) {
  return jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: "7d" });
}

export function authRequired(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return res.status(401).json({ message: "请先登录" });

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const db = readDb();
    const user = db.users.find((item) => item.id === payload.id);
    if (!user) return res.status(401).json({ message: "账号不存在" });
    if (user.banned) return res.status(403).json({ message: "账号已被封禁" });
    req.user = user;
    req.publicUser = publicUser(user);
    next();
  } catch {
    res.status(401).json({ message: "登录已过期，请重新登录" });
  }
}

export function adminRequired(req, res, next) {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ message: "需要管理员权限" });
  }
  next();
}
