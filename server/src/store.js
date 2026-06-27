import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { v4 as uuid } from "uuid";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.resolve(__dirname, "../data");
const dataFile = path.join(dataDir, "db.json");

const now = () => new Date().toISOString();

const defaultDb = () => {
  const adminId = uuid();
  return {
    users: [
      {
        id: adminId,
        username: "admin",
        passwordHash: bcrypt.hashSync("admin123", 10),
        role: "admin",
        nickname: "管理员",
        avatarUrl: "",
        bio: "系统管理员",
        signature: "守护本地聊天室",
        status: "offline",
        lastOnlineAt: null,
        banned: false,
        mutedUntil: null,
        privacy: { allowSearch: true, showOnline: true },
        settings: { doNotDisturb: false },
        createdAt: now()
      }
    ],
    friendRequests: [],
    friendships: [],
    blocks: [],
    messages: [],
    groups: [],
    groupMembers: [],
    moments: [],
    comments: [],
    likes: [],
    notifications: [],
    systemSettings: {
      appName: "本地聊天",
      registrationOpen: true
    },
    auditLogs: []
  };
};

function ensureDb() {
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(dataFile)) {
    fs.writeFileSync(dataFile, JSON.stringify(defaultDb(), null, 2), "utf8");
  }
}

ensureDb();

export function readDb() {
  ensureDb();
  return JSON.parse(fs.readFileSync(dataFile, "utf8"));
}

export function writeDb(db) {
  fs.writeFileSync(dataFile, JSON.stringify(db, null, 2), "utf8");
}

export function updateDb(mutator) {
  const db = readDb();
  const result = mutator(db);
  writeDb(db);
  return result;
}

export function publicUser(user) {
  if (!user) return null;
  const { passwordHash, ...safeUser } = user;
  return safeUser;
}

export function makeNotification(db, userId, type, title, content, data = {}) {
  const notification = {
    id: uuid(),
    userId,
    type,
    title,
    content,
    data,
    read: false,
    createdAt: now()
  };
  db.notifications.push(notification);
  return notification;
}

export function audit(db, actorId, action, detail = {}) {
  db.auditLogs.push({
    id: uuid(),
    actorId,
    action,
    detail,
    createdAt: now()
  });
}

export function isFriend(db, userA, userB) {
  return db.friendships.some(
    (item) =>
      (item.userId === userA && item.friendId === userB) ||
      (item.userId === userB && item.friendId === userA)
  );
}

export function isBlocked(db, userA, userB) {
  return db.blocks.some((item) => item.userId === userA && item.blockedUserId === userB);
}

export function pairKey(userA, userB) {
  return [userA, userB].sort().join(":");
}

export { now, uuid };
