import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import multer from "multer";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import {
  audit,
  isBlocked,
  isFriend,
  makeNotification,
  now,
  pairKey,
  publicUser,
  readDb,
  updateDb,
  uuid,
  writeDb
} from "./store.js";
import { adminRequired, authRequired, signToken } from "./auth.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "../..");
const publicDir = path.join(rootDir, "public");
const uploadDir = path.join(publicDir, "uploads");
fs.mkdirSync(uploadDir, { recursive: true });

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
const upload = multer({ dest: uploadDir, limits: { fileSize: 5 * 1024 * 1024 } });

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(publicDir));

const localNetworkAddress = () => {
  const interfaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, values] of Object.entries(interfaces)) {
    for (const item of values || []) {
      if (item.family === "IPv4" && !item.internal) {
        candidates.push({ name, address: item.address });
      }
    }
  }
  const realAdapter = candidates.find((item) => !/vmware|virtual|vbox|hyper-v|docker|wsl/i.test(item.name));
  return realAdapter?.address || candidates[0]?.address || "";
};

const emitToUser = (userId, event, payload) => {
  io.to(`user:${userId}`).emit(event, payload);
};

const requireWritableUser = (user) => {
  if (user.mutedUntil && new Date(user.mutedUntil) > new Date()) {
    return "账号正在禁言中";
  }
  return "";
};

const unreadForUser = (db, userId) =>
  db.messages.filter((message) => {
    if (message.deleted) return false;
    if (message.senderId === userId) return false;
    if (message.readBy?.includes(userId)) return false;
    if (message.type === "direct") return message.receiverId === userId;
    return db.groupMembers.some((member) => member.groupId === message.groupId && member.userId === userId);
  }).length;

const shapeMessage = (db, message, options = {}) => {
  const shaped = {
    ...message,
    sender: publicUser(db.users.find((user) => user.id === message.senderId))
  };
  if (message.replyToId) {
    const replyTo = db.messages.find((item) => item.id === message.replyToId);
    if (replyTo) {
      shaped.replyTo = {
        id: replyTo.id,
        sender: publicUser(db.users.find((user) => user.id === replyTo.senderId)),
        text: lastMessageText(replyTo)
      };
    }
  }
  if (message.deleted && !options.admin) {
    shaped.content = "该消息已被删除";
    shaped.imageUrl = "";
    shaped.messageType = "deleted";
  }
  return shaped;
};

const getFriendship = (db, userA, userB) =>
  db.friendships.find(
    (item) =>
      (item.userId === userA && item.friendId === userB) ||
      (item.userId === userB && item.friendId === userA)
  );

const friendView = (db, currentUserId, friendId) => {
  const friend = publicUser(db.users.find((user) => user.id === friendId));
  if (!friend) return null;
  const friendship = getFriendship(db, currentUserId, friendId) || {};
  const profile = friendship.profiles?.[currentUserId] || {};
  return {
    ...friend,
    remark: profile.remark || "",
    tags: profile.tags || [],
    displayName: profile.remark || friend.nickname
  };
};

const conversationSettings = (db, userId, conversationId) => {
  const user = db.users.find((item) => item.id === userId);
  user.settings ||= {};
  user.settings.conversations ||= {};
  user.settings.conversations[conversationId] ||= { pinned: false, muted: false };
  return user.settings.conversations[conversationId];
};

const lastMessageText = (message) => {
  if (!message) return "";
  if (message.deleted) return "该消息已被删除";
  if (message.messageType === "image") return "[图片]";
  return message.content || "";
};

const dateBoundary = (value, endOfDay = false) => {
  if (!value) return "";
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}`);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
};

const adminDateRange = (req) => ({
  from: dateBoundary(req.query.from),
  to: dateBoundary(req.query.to, true)
});

const inDateRange = (value, range) => {
  if (!value) return false;
  if (range.from && String(value) < range.from) return false;
  if (range.to && String(value) > range.to) return false;
  return true;
};

const filterByDateRange = (items, range, getValue = (item) => item.createdAt) =>
  items.filter((item) => inDateRange(getValue(item), range));

const buildConversations = (db, userId) => {
  const directConversations = db.friendships
    .filter((item) => item.userId === userId || item.friendId === userId)
    .map((item) => {
      const friendId = item.userId === userId ? item.friendId : item.userId;
      const friend = friendView(db, userId, friendId);
      const id = pairKey(userId, friendId);
      const messages = db.messages.filter((message) => message.type === "direct" && message.conversationId === id);
      const lastMessage = messages.at(-1) || null;
      const settings = conversationSettings(db, userId, id);
      if (settings.hiddenAt && (!lastMessage || String(lastMessage.createdAt) <= String(settings.hiddenAt))) return null;
      return {
        type: "direct",
        id,
        targetId: friendId,
        name: friend?.displayName || "好友",
        subtitle: friend?.signature || friend?.username || "",
        avatarUser: friend,
        lastMessage: lastMessage ? shapeMessage(db, lastMessage) : null,
        lastMessageText: lastMessageText(lastMessage),
        unreadCount: messages.filter((message) => !message.deleted && message.senderId !== userId && !message.readBy?.includes(userId)).length,
        updatedAt: lastMessage?.createdAt || item.createdAt,
        pinned: Boolean(settings.pinned),
        muted: Boolean(settings.muted)
      };
    });

  const groupConversations = db.groupMembers
    .filter((member) => member.userId === userId)
    .map((member) => {
      const group = db.groups.find((item) => item.id === member.groupId);
      if (!group) return null;
      const messages = db.messages.filter((message) => message.type === "group" && message.groupId === group.id);
      const lastMessage = messages.at(-1) || null;
      const settings = conversationSettings(db, userId, group.id);
      if (settings.hiddenAt && (!lastMessage || String(lastMessage.createdAt) <= String(settings.hiddenAt))) return null;
      return {
        type: "group",
        id: group.id,
        name: group.name,
        subtitle: group.announcement || "群聊",
        group,
        lastMessage: lastMessage ? shapeMessage(db, lastMessage) : null,
        lastMessageText: lastMessageText(lastMessage),
        unreadCount: messages.filter((message) => !message.deleted && message.senderId !== userId && !message.readBy?.includes(userId)).length,
        updatedAt: lastMessage?.createdAt || group.createdAt,
        pinned: Boolean(settings.pinned),
        muted: Boolean(settings.muted)
      };
    })
    .filter(Boolean);

  return [...directConversations, ...groupConversations].filter(Boolean).sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.unreadCount !== b.unreadCount) return a.unreadCount ? -1 : 1;
    return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
  });
};

app.get("/", (_req, res) => {
  res.redirect("/app.html");
});

app.post("/api/auth/register", (req, res) => {
  const { username, password, nickname } = req.body;
  if (!username || !password) return res.status(400).json({ message: "请输入账号和密码" });
  if (password.length < 6) return res.status(400).json({ message: "密码至少 6 位" });

  const result = updateDb((db) => {
    if (!db.systemSettings.registrationOpen) return { error: "系统暂未开放注册" };
    if (db.users.some((user) => user.username === username)) return { error: "账号已存在" };
    const user = {
      id: uuid(),
      username,
      passwordHash: bcrypt.hashSync(password, 10),
      role: "user",
      nickname: nickname || username,
      avatarUrl: "",
      bio: "",
      signature: "",
      status: "offline",
      lastOnlineAt: null,
      banned: false,
      mutedUntil: null,
      privacy: { allowSearch: true, showOnline: true },
      settings: { doNotDisturb: false },
      createdAt: now()
    };
    db.users.push(user);
    makeNotification(db, user.id, "system", "欢迎加入", "你的本地聊天账号已经创建成功。");
    return { user };
  });

  if (result.error) return res.status(400).json({ message: result.error });
  res.json({ token: signToken(result.user), user: publicUser(result.user) });
});

app.post("/api/auth/login", (req, res) => {
  const { username, password } = req.body;
  const result = updateDb((db) => {
    const user = db.users.find((item) => item.username === username);
    if (!user || !bcrypt.compareSync(password || "", user.passwordHash)) return { error: "账号或密码错误" };
    if (user.banned) return { error: "账号已被封禁" };
    user.status = "online";
    return { user };
  });
  if (result.error) return res.status(400).json({ message: result.error });
  res.json({ token: signToken(result.user), user: publicUser(result.user) });
});

app.post("/api/auth/logout", authRequired, (req, res) => {
  updateDb((db) => {
    const user = db.users.find((item) => item.id === req.user.id);
    user.status = "offline";
    user.lastOnlineAt = now();
  });
  res.json({ ok: true });
});

app.get("/api/me", authRequired, (req, res) => {
  const db = readDb();
  res.json({
    user: publicUser(db.users.find((user) => user.id === req.user.id)),
    unreadCount: unreadForUser(db, req.user.id)
  });
});

app.patch("/api/me", authRequired, (req, res) => {
  const allowed = ["nickname", "avatarUrl", "bio", "signature", "privacy", "settings"];
  const result = updateDb((db) => {
    const user = db.users.find((item) => item.id === req.user.id);
    for (const key of allowed) {
      if (req.body[key] === undefined) continue;
      if ((key === "privacy" || key === "settings") && req.body[key] && typeof req.body[key] === "object" && !Array.isArray(req.body[key])) {
        user[key] = { ...(user[key] || {}), ...req.body[key] };
      } else {
        user[key] = req.body[key];
      }
    }
    return publicUser(user);
  });
  res.json({ user: result });
});

app.post("/api/me/password", authRequired, (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!newPassword || newPassword.length < 6) return res.status(400).json({ message: "新密码至少 6 位" });
  const result = updateDb((db) => {
    const user = db.users.find((item) => item.id === req.user.id);
    if (!bcrypt.compareSync(oldPassword || "", user.passwordHash)) return { error: "原密码错误" };
    user.passwordHash = bcrypt.hashSync(newPassword, 10);
    return { ok: true };
  });
  if (result.error) return res.status(400).json({ message: result.error });
  res.json({ ok: true });
});

app.post("/api/uploads", authRequired, upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ message: "请选择文件" });
  res.json({ url: `/uploads/${req.file.filename}` });
});

app.get("/api/users/search", authRequired, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  if (!q) return res.json({ users: [] });
  const db = readDb();
  const users = db.users
    .filter((user) => !user.banned)
    .filter((user) => user.id !== req.user.id)
    .filter((user) => user.privacy?.allowSearch !== false)
    .filter((user) => user.username.toLowerCase().includes(q) || user.nickname.toLowerCase().includes(q))
    .slice(0, 20)
    .map(publicUser);
  res.json({ users });
});

app.get("/api/friends", authRequired, (req, res) => {
  const db = readDb();
  const friends = db.friendships
    .filter((item) => item.userId === req.user.id || item.friendId === req.user.id)
    .map((item) => (item.userId === req.user.id ? item.friendId : item.userId))
    .map((id) => friendView(db, req.user.id, id))
    .filter(Boolean);
  res.json({ friends });
});

app.patch("/api/friends/:id/profile", authRequired, (req, res) => {
  const result = updateDb((db) => {
    const friendship = getFriendship(db, req.user.id, req.params.id);
    if (!friendship) return { error: "好友不存在" };
    friendship.profiles ||= {};
    friendship.profiles[req.user.id] ||= {};
    if (req.body.remark !== undefined) friendship.profiles[req.user.id].remark = String(req.body.remark || "").trim();
    if (req.body.tags !== undefined) {
      friendship.profiles[req.user.id].tags = Array.isArray(req.body.tags)
        ? req.body.tags.map((item) => String(item).trim()).filter(Boolean)
        : String(req.body.tags || "")
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
    }
    return { friend: friendView(db, req.user.id, req.params.id) };
  });
  if (result.error) return res.status(404).json({ message: result.error });
  res.json({ friend: result.friend });
});

app.get("/api/conversations", authRequired, (req, res) => {
  const db = readDb();
  res.json({ conversations: buildConversations(db, req.user.id) });
});

app.patch("/api/conversations/settings", authRequired, (req, res) => {
  const { id, pinned, muted } = req.body;
  if (!id) return res.status(400).json({ message: "会话不存在" });
  const settings = updateDb((db) => {
    const item = conversationSettings(db, req.user.id, id);
    if (pinned !== undefined) item.pinned = Boolean(pinned);
    if (muted !== undefined) item.muted = Boolean(muted);
    return item;
  });
  res.json({ settings });
});

app.delete("/api/conversations/:id", authRequired, (req, res) => {
  const settings = updateDb((db) => {
    const item = conversationSettings(db, req.user.id, req.params.id);
    item.hiddenAt = now();
    item.pinned = false;
    return item;
  });
  res.json({ settings });
});

app.post("/api/friends/requests", authRequired, (req, res) => {
  const { toUserId, message } = req.body;
  const result = updateDb((db) => {
    const toUser = db.users.find((user) => user.id === toUserId);
    if (!toUser) return { error: "用户不存在" };
    if (toUser.id === req.user.id) return { error: "不能添加自己" };
    if (isBlocked(db, toUser.id, req.user.id) || isBlocked(db, req.user.id, toUser.id)) {
      return { error: "当前无法发送好友申请" };
    }
    if (isFriend(db, req.user.id, toUser.id)) return { error: "已经是好友" };
    const existing = db.friendRequests.find(
      (item) => item.fromUserId === req.user.id && item.toUserId === toUser.id && item.status === "pending"
    );
    if (existing) return { request: existing };
    const request = {
      id: uuid(),
      fromUserId: req.user.id,
      toUserId: toUser.id,
      message: message || "",
      status: "pending",
      createdAt: now()
    };
    db.friendRequests.push(request);
    const notification = makeNotification(db, toUser.id, "friend_request", "新的好友申请", `${req.user.nickname} 想添加你为好友`, { requestId: request.id });
    emitToUser(toUser.id, "notification:new", notification);
    return { request };
  });
  if (result.error) return res.status(400).json({ message: result.error });
  res.json({ request: result.request });
});

app.get("/api/friends/requests", authRequired, (req, res) => {
  const db = readDb();
  const requests = db.friendRequests
    .filter((item) => item.toUserId === req.user.id || item.fromUserId === req.user.id)
    .map((item) => ({
      ...item,
      fromUser: publicUser(db.users.find((user) => user.id === item.fromUserId)),
      toUser: publicUser(db.users.find((user) => user.id === item.toUserId))
    }));
  res.json({ requests });
});

app.post("/api/friends/requests/:id/:action", authRequired, (req, res) => {
  const action = req.params.action;
  const result = updateDb((db) => {
    const request = db.friendRequests.find((item) => item.id === req.params.id);
    if (!request || request.toUserId !== req.user.id || request.status !== "pending") return { error: "申请不存在" };
    if (!["accept", "reject"].includes(action)) return { error: "操作不正确" };
    request.status = action === "accept" ? "accepted" : "rejected";
    request.handledAt = now();
    if (action === "accept" && !isFriend(db, request.fromUserId, request.toUserId)) {
      db.friendships.push({ id: uuid(), userId: request.fromUserId, friendId: request.toUserId, profiles: {}, createdAt: now() });
      makeNotification(db, request.fromUserId, "friend_accept", "好友申请已通过", `${req.user.nickname} 已通过你的好友申请`);
    }
    return { request };
  });
  if (result.error) return res.status(400).json({ message: result.error });
  res.json({ request: result.request });
});

app.delete("/api/friends/:id", authRequired, (req, res) => {
  updateDb((db) => {
    db.friendships = db.friendships.filter(
      (item) =>
        !(
          (item.userId === req.user.id && item.friendId === req.params.id) ||
          (item.friendId === req.user.id && item.userId === req.params.id)
        )
    );
  });
  res.json({ ok: true });
});

app.post("/api/blocks/:id", authRequired, (req, res) => {
  updateDb((db) => {
    if (!db.blocks.some((item) => item.userId === req.user.id && item.blockedUserId === req.params.id)) {
      db.blocks.push({ id: uuid(), userId: req.user.id, blockedUserId: req.params.id, createdAt: now() });
    }
  });
  res.json({ ok: true });
});

app.get("/api/messages/direct/:friendId", authRequired, (req, res) => {
  const db = readDb();
  const key = pairKey(req.user.id, req.params.friendId);
  const messages = db.messages
    .filter((message) => message.type === "direct" && message.conversationId === key)
    .map((message) => shapeMessage(db, message));
  res.json({ messages });
});

app.post("/api/messages/direct", authRequired, (req, res) => {
  const { receiverId, content, messageType = "text", imageUrl = "", replyToId = "" } = req.body;
  const blockedMessage = requireWritableUser(req.user);
  if (blockedMessage) return res.status(403).json({ message: blockedMessage });
  const result = updateDb((db) => {
    const receiver = db.users.find((user) => user.id === receiverId);
    if (!receiver) return { error: "接收人不存在" };
    if (!isFriend(db, req.user.id, receiverId)) return { error: "请先添加好友" };
    if (isBlocked(db, req.user.id, receiverId) || isBlocked(db, receiverId, req.user.id)) return { error: "当前无法发送消息" };
    const message = {
      id: uuid(),
      type: "direct",
      conversationId: pairKey(req.user.id, receiverId),
      senderId: req.user.id,
      receiverId,
      messageType,
      content: content || "",
      imageUrl,
      replyToId,
      readBy: [req.user.id],
      deleted: false,
      createdAt: now()
    };
    db.messages.push(message);
    return { message: shapeMessage(db, message) };
  });
  if (result.error) return res.status(400).json({ message: result.error });
  emitToUser(receiverId, "message:new", result.message);
  emitToUser(req.user.id, "message:new", result.message);
  res.json({ message: result.message });
});

app.post("/api/messages/read", authRequired, (req, res) => {
  const { messageIds = [] } = req.body;
  updateDb((db) => {
    db.messages.forEach((message) => {
      if (messageIds.includes(message.id) && !message.readBy.includes(req.user.id)) {
        message.readBy.push(req.user.id);
      }
    });
  });
  res.json({ ok: true });
});

app.delete("/api/messages/:id", authRequired, (req, res) => {
  const result = updateDb((db) => {
    const message = db.messages.find((item) => item.id === req.params.id);
    if (!message) return { error: "消息不存在" };
    if (message.senderId !== req.user.id && req.user.role !== "admin") return { error: "只能撤回自己发送的消息" };
    message.deleted = true;
    message.deletedAt = now();
    message.deletedBy = req.user.id;
    const visibleMessage = shapeMessage(db, message);
    const userIds = message.type === "direct"
      ? [message.senderId, message.receiverId]
      : db.groupMembers.filter((member) => member.groupId === message.groupId).map((member) => member.userId);
    return { message: visibleMessage, userIds };
  });
  if (result.error) return res.status(403).json({ message: result.error });
  result.userIds.forEach((userId) => emitToUser(userId, "message:updated", result.message));
  res.json({ message: result.message });
});

app.get("/api/groups", authRequired, (req, res) => {
  const db = readDb();
  const groups = db.groupMembers
    .filter((member) => member.userId === req.user.id)
    .map((member) => db.groups.find((group) => group.id === member.groupId))
    .filter(Boolean);
  res.json({ groups });
});

app.post("/api/groups", authRequired, (req, res) => {
  const { name, memberIds = [], announcement = "" } = req.body;
  if (!name) return res.status(400).json({ message: "请输入群名称" });
  const group = updateDb((db) => {
    const item = { id: uuid(), name, ownerId: req.user.id, announcement, createdAt: now() };
    db.groups.push(item);
    const uniqueMembers = [...new Set([req.user.id, ...memberIds])];
    uniqueMembers.forEach((userId) => db.groupMembers.push({ id: uuid(), groupId: item.id, userId, role: userId === req.user.id ? "owner" : "member", joinedAt: now() }));
    uniqueMembers.filter((userId) => userId !== req.user.id).forEach((userId) => makeNotification(db, userId, "group_invite", "群聊邀请", `${req.user.nickname} 邀请你加入群聊 ${name}`, { groupId: item.id }));
    return item;
  });
  res.json({ group });
});

app.get("/api/groups/:id/messages", authRequired, (req, res) => {
  const db = readDb();
  const inGroup = db.groupMembers.some((member) => member.groupId === req.params.id && member.userId === req.user.id);
  if (!inGroup) return res.status(403).json({ message: "你不在这个群里" });
  const messages = db.messages
    .filter((message) => message.type === "group" && message.groupId === req.params.id)
    .map((message) => shapeMessage(db, message));
  res.json({ messages });
});

app.post("/api/groups/:id/messages", authRequired, (req, res) => {
  const { content, messageType = "text", imageUrl = "", replyToId = "" } = req.body;
  const blockedMessage = requireWritableUser(req.user);
  if (blockedMessage) return res.status(403).json({ message: blockedMessage });
  const result = updateDb((db) => {
    const members = db.groupMembers.filter((member) => member.groupId === req.params.id);
    if (!members.some((member) => member.userId === req.user.id)) return { error: "你不在这个群里" };
    const message = {
      id: uuid(),
      type: "group",
      groupId: req.params.id,
      senderId: req.user.id,
      messageType,
      content: content || "",
      imageUrl,
      replyToId,
      readBy: [req.user.id],
      deleted: false,
      createdAt: now()
    };
    db.messages.push(message);
    return { message: shapeMessage(db, message), members };
  });
  if (result.error) return res.status(400).json({ message: result.error });
  result.members.forEach((member) => emitToUser(member.userId, "message:new", result.message));
  res.json({ message: result.message });
});

app.patch("/api/groups/:id", authRequired, (req, res) => {
  const result = updateDb((db) => {
    const group = db.groups.find((item) => item.id === req.params.id);
    const member = db.groupMembers.find((item) => item.groupId === req.params.id && item.userId === req.user.id);
    if (!group || !member) return { error: "群聊不存在" };
    if (member.role !== "owner") return { error: "只有群主可以修改" };
    if (req.body.name !== undefined) group.name = req.body.name;
    if (req.body.announcement !== undefined) group.announcement = req.body.announcement;
    return { group };
  });
  if (result.error) return res.status(400).json({ message: result.error });
  res.json({ group: result.group });
});

app.post("/api/groups/:id/members", authRequired, (req, res) => {
  const { userIds = [] } = req.body;
  const result = updateDb((db) => {
    const member = db.groupMembers.find((item) => item.groupId === req.params.id && item.userId === req.user.id);
    const group = db.groups.find((item) => item.id === req.params.id);
    if (!group || !member) return { error: "群聊不存在" };
    userIds.forEach((userId) => {
      if (!db.groupMembers.some((item) => item.groupId === req.params.id && item.userId === userId)) {
        db.groupMembers.push({ id: uuid(), groupId: req.params.id, userId, role: "member", joinedAt: now() });
        makeNotification(db, userId, "group_invite", "群聊邀请", `${req.user.nickname} 邀请你加入群聊 ${group.name}`, { groupId: group.id });
      }
    });
    return { group };
  });
  if (result.error) return res.status(400).json({ message: result.error });
  res.json({ ok: true });
});

app.delete("/api/groups/:id/members/me", authRequired, (req, res) => {
  updateDb((db) => {
    db.groupMembers = db.groupMembers.filter((member) => !(member.groupId === req.params.id && member.userId === req.user.id));
  });
  res.json({ ok: true });
});

app.get("/api/moments", authRequired, (req, res) => {
  const db = readDb();
  const friendIds = db.friendships
    .filter((item) => item.userId === req.user.id || item.friendId === req.user.id)
    .map((item) => (item.userId === req.user.id ? item.friendId : item.userId));
  const visibleUserIds = new Set([req.user.id, ...friendIds]);
  const moments = db.moments
    .filter((moment) => {
      if (moment.deleted) return false;
      if (moment.userId === req.user.id) return true;
      if (moment.visibility === "private") return false;
      return visibleUserIds.has(moment.userId);
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((moment) => ({
      ...moment,
      user: publicUser(db.users.find((user) => user.id === moment.userId)),
      likes: db.likes
        .filter((like) => like.momentId === moment.id)
        .map((like) => ({ ...like, user: publicUser(db.users.find((user) => user.id === like.userId)) })),
      comments: db.comments
        .filter((comment) => comment.momentId === moment.id && !comment.deleted)
        .map((comment) => {
          const replyTo = comment.replyToId
            ? db.comments.find((item) => item.id === comment.replyToId && item.momentId === moment.id && !item.deleted)
            : null;
          return {
            ...comment,
            user: publicUser(db.users.find((user) => user.id === comment.userId)),
            replyTo: replyTo ? {
              id: replyTo.id,
              user: publicUser(db.users.find((user) => user.id === replyTo.userId)),
              content: replyTo.content,
              createdAt: replyTo.createdAt
            } : null
          };
        })
    }));
  res.json({ moments });
});

app.post("/api/moments", authRequired, (req, res) => {
  const { content, imageUrls = [], visibility = "friends" } = req.body;
  const blockedMessage = requireWritableUser(req.user);
  if (blockedMessage) return res.status(403).json({ message: blockedMessage });
  const moment = updateDb((db) => {
    const item = {
      id: uuid(),
      userId: req.user.id,
      content: content || "",
      imageUrls,
      visibility: ["friends", "private"].includes(visibility) ? visibility : "friends",
      deleted: false,
      createdAt: now()
    };
    db.moments.push(item);
    return item;
  });
  res.json({ moment });
});

app.post("/api/moments/:id/like", authRequired, (req, res) => {
  updateDb((db) => {
    const existing = db.likes.find((like) => like.momentId === req.params.id && like.userId === req.user.id);
    if (existing) {
      db.likes = db.likes.filter((like) => like.id !== existing.id);
    } else {
      db.likes.push({ id: uuid(), momentId: req.params.id, userId: req.user.id, createdAt: now() });
    }
  });
  res.json({ ok: true });
});

app.post("/api/moments/:id/comments", authRequired, (req, res) => {
  const { content, replyToId } = req.body;
  if (!content) return res.status(400).json({ message: "请输入评论内容" });
  const comment = updateDb((db) => {
    if (replyToId) {
      const replyTo = db.comments.find((item) => item.id === replyToId && item.momentId === req.params.id && !item.deleted);
      if (!replyTo) return { error: "回复的评论不存在" };
    }
    const item = {
      id: uuid(),
      momentId: req.params.id,
      userId: req.user.id,
      replyToId: replyToId || null,
      content,
      deleted: false,
      createdAt: now()
    };
    db.comments.push(item);
    return item;
  });
  if (comment.error) return res.status(400).json({ message: comment.error });
  res.json({ comment });
});

app.delete("/api/moments/:id", authRequired, (req, res) => {
  const result = updateDb((db) => {
    const moment = db.moments.find((item) => item.id === req.params.id);
    if (!moment) return { error: "动态不存在" };
    if (moment.userId !== req.user.id && req.user.role !== "admin") return { error: "不能删除别人的动态" };
    moment.deleted = true;
    return { ok: true };
  });
  if (result.error) return res.status(403).json({ message: result.error });
  res.json({ ok: true });
});

app.get("/api/notifications", authRequired, (req, res) => {
  const db = readDb();
  const notifications = db.notifications
    .filter((item) => item.userId === req.user.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ notifications });
});

app.post("/api/notifications/read", authRequired, (req, res) => {
  updateDb((db) => {
    db.notifications.forEach((notification) => {
      if (notification.userId === req.user.id) notification.read = true;
    });
  });
  res.json({ ok: true });
});

app.get("/api/search", authRequired, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const db = readDb();
  const userId = req.user.id;
  const friends = db.friendships
    .filter((item) => item.userId === userId || item.friendId === userId)
    .map((item) => publicUser(db.users.find((user) => user.id === (item.userId === userId ? item.friendId : item.userId))))
    .filter((user) => user?.nickname.toLowerCase().includes(q) || user?.username.toLowerCase().includes(q));
  const groups = db.groupMembers
    .filter((member) => member.userId === userId)
    .map((member) => db.groups.find((group) => group.id === member.groupId))
    .filter((group) => group?.name.toLowerCase().includes(q));
  const messages = db.messages
    .filter((message) => !message.deleted && message.content?.toLowerCase().includes(q))
    .filter((message) => message.senderId === userId || message.receiverId === userId || db.groupMembers.some((member) => member.groupId === message.groupId && member.userId === userId))
    .slice(-50)
    .map((message) => shapeMessage(db, message));
  const moments = db.moments.filter((moment) => !moment.deleted && moment.content?.toLowerCase().includes(q)).slice(0, 50);
  res.json({ friends, groups, messages, moments });
});

app.get("/api/admin/stats", authRequired, adminRequired, (req, res) => {
  const db = readDb();
  const range = adminDateRange(req);
  const users = filterByDateRange(db.users, range);
  const messages = filterByDateRange(db.messages, range);
  const groups = filterByDateRange(db.groups, range);
  const moments = filterByDateRange(db.moments, range);
  const auditLogs = filterByDateRange(db.auditLogs, range);
  res.json({
    users: users.length,
    onlineUsers: db.users.filter((user) => user.status === "online").length,
    messages: messages.filter((message) => !message.deleted).length,
    activeUsers: new Set(messages.map((message) => message.senderId)).size,
    violations: auditLogs.filter((log) => ["ban_user", "mute_user", "delete_content"].includes(log.action)).length,
    groups: groups.length,
    moments: moments.filter((moment) => !moment.deleted).length
  });
});

app.get("/api/admin/users", authRequired, adminRequired, (req, res) => {
  const db = readDb();
  const users = filterByDateRange(db.users, adminDateRange(req));
  res.json({ users: users.map(publicUser) });
});

app.patch("/api/admin/users/:id", authRequired, adminRequired, (req, res) => {
  const result = updateDb((db) => {
    const user = db.users.find((item) => item.id === req.params.id);
    if (!user) return { error: "用户不存在" };
    if (req.body.banned !== undefined) {
      user.banned = Boolean(req.body.banned);
      audit(db, req.user.id, "ban_user", { userId: user.id, banned: user.banned });
    }
    if (req.body.mutedMinutes !== undefined) {
      user.mutedUntil = req.body.mutedMinutes > 0 ? new Date(Date.now() + Number(req.body.mutedMinutes) * 60000).toISOString() : null;
      audit(db, req.user.id, "mute_user", { userId: user.id, mutedUntil: user.mutedUntil });
    }
    if (req.body.role !== undefined) user.role = req.body.role;
    return { user: publicUser(user) };
  });
  if (result.error) return res.status(404).json({ message: result.error });
  res.json({ user: result.user });
});

app.get("/api/admin/messages", authRequired, adminRequired, (req, res) => {
  const db = readDb();
  const q = String(req.query.q || "").trim().toLowerCase();
  const range = adminDateRange(req);
  const messages = db.messages
    .filter((message) => inDateRange(message.createdAt, range))
    .filter((message) => !q || message.content?.toLowerCase().includes(q))
    .slice(-200)
    .reverse()
    .map((message) => shapeMessage(db, message, { admin: true }));
  res.json({ messages });
});

app.delete("/api/admin/messages/:id", authRequired, adminRequired, (req, res) => {
  const result = updateDb((db) => {
    const message = db.messages.find((item) => item.id === req.params.id);
    if (message) {
      message.deleted = true;
      message.deletedAt = now();
      message.deletedBy = req.user.id;
      audit(db, req.user.id, "delete_content", { type: "message", id: message.id });
      const userIds = message.type === "direct"
        ? [message.senderId, message.receiverId]
        : db.groupMembers.filter((member) => member.groupId === message.groupId).map((member) => member.userId);
      return { message: shapeMessage(db, message), userIds };
    }
    return { message: null, userIds: [] };
  });
  result.userIds.forEach((userId) => emitToUser(userId, "message:updated", result.message));
  res.json({ ok: true });
});

app.get("/api/admin/moments", authRequired, adminRequired, (req, res) => {
  const db = readDb();
  const range = adminDateRange(req);
  const moments = db.moments
    .filter((moment) => !moment.deleted)
    .filter((moment) => inDateRange(moment.createdAt, range))
    .map((moment) => ({ ...moment, user: publicUser(db.users.find((user) => user.id === moment.userId)) }));
  res.json({ moments });
});

app.get("/api/admin/groups", authRequired, adminRequired, (req, res) => {
  const db = readDb();
  const groups = filterByDateRange(db.groups, adminDateRange(req))
    .map((group) => ({
      ...group,
      members: db.groupMembers.filter((member) => member.groupId === group.id).length
    }));
  res.json({ groups });
});

app.delete("/api/admin/groups/:id", authRequired, adminRequired, (req, res) => {
  updateDb((db) => {
    db.groups = db.groups.filter((group) => group.id !== req.params.id);
    db.groupMembers = db.groupMembers.filter((member) => member.groupId !== req.params.id);
    db.messages.forEach((message) => {
      if (message.groupId === req.params.id) message.deleted = true;
    });
    audit(db, req.user.id, "delete_content", { type: "group", id: req.params.id });
  });
  res.json({ ok: true });
});

app.get("/api/admin/settings", authRequired, adminRequired, (req, res) => {
  const db = readDb();
  const range = adminDateRange(req);
  const auditLogs = filterByDateRange(db.auditLogs, range)
    .filter((log) => log.action === "update_settings")
    .map((log) => ({ ...log, actor: publicUser(db.users.find((user) => user.id === log.actorId)) }))
    .reverse();
  res.json({ settings: db.systemSettings, auditLogs });
});

app.patch("/api/admin/settings", authRequired, adminRequired, (req, res) => {
  const settings = updateDb((db) => {
    db.systemSettings = { ...db.systemSettings, ...req.body };
    audit(db, req.user.id, "update_settings", req.body);
    return db.systemSettings;
  });
  res.json({ settings });
});

app.post("/api/admin/backup", authRequired, adminRequired, (_req, res) => {
  const db = readDb();
  res.setHeader("Content-Disposition", "attachment; filename=chat-backup.json");
  res.json(db);
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error("unauthorized"));
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET || "local-chat-dev-secret-change-me");
    socket.userId = payload.id;
    next();
  } catch {
    next(new Error("unauthorized"));
  }
});

io.on("connection", (socket) => {
  socket.join(`user:${socket.userId}`);
  updateDb((db) => {
    const user = db.users.find((item) => item.id === socket.userId);
    if (user) user.status = "online";
  });

  socket.on("disconnect", () => {
    updateDb((db) => {
      const user = db.users.find((item) => item.id === socket.userId);
      if (user) {
        user.status = "offline";
        user.lastOnlineAt = now();
      }
    });
  });
});

let selectedPort = Number(process.env.PORT || 3000);

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    selectedPort += 1;
    server.listen(selectedPort);
    return;
  }
  throw error;
});

server.on("listening", () => {
  const address = server.address();
  const port = typeof address === "object" ? address.port : selectedPort;
  const networkAddress = localNetworkAddress();
  console.log(`Local chat is running at http://localhost:${port}`);
  if (networkAddress) console.log(`Phone on same Wi-Fi: http://${networkAddress}:${port}`);
  console.log("Default admin: admin / admin123");
});

server.listen(selectedPort);
