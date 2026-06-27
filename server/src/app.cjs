const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || "local-dev-change-this-secret";
const ROOT_DIR = path.resolve(__dirname, "../..");
const DATA_DIR = path.join(__dirname, "../data");
const DATA_FILE = path.join(DATA_DIR, "chat-data.json");
const UPLOADS_DIR = path.join(__dirname, "../uploads");
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "Admin123456";

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${id()}${path.extname(file.originalname)}`)
  }),
  limits: { fileSize: 5 * 1024 * 1024 }
});

const emptyDb = () => ({
  users: [],
  friendRequests: [],
  friendships: [],
  groups: [],
  messages: [],
  moments: [],
  notifications: []
});

let db = emptyDb();

function id() {
  return crypto.randomUUID();
}

function now() {
  return new Date().toISOString();
}

function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(emptyDb(), null, 2));
  }
  db = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  for (const key of Object.keys(emptyDb())) {
    if (!Array.isArray(db[key])) db[key] = [];
  }
  seedAdmin();
}

function saveDb() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function seedAdmin() {
  if (db.users.some((user) => user.role === "admin")) return;
  db.users.push({
    id: id(),
    username: ADMIN_USERNAME,
    passwordHash: bcrypt.hashSync(ADMIN_PASSWORD, 10),
    role: "admin",
    nickname: "Admin",
    avatarUrl: "",
    bio: "",
    signature: "Local admin",
    status: "offline",
    lastOnlineAt: null,
    banned: false,
    mutedUntil: null,
    privacy: { allowSearch: true, showOnlineStatus: true },
    settings: { doNotDisturb: false },
    createdAt: now(),
    updatedAt: now()
  });
  saveDb();
}

function publicUser(user) {
  if (!user) return null;
  const { passwordHash, ...safeUser } = user;
  return safeUser;
}

function tokenFor(user) {
  return jwt.sign({ userId: user.id, role: user.role }, JWT_SECRET, { expiresIn: "7d" });
}

function authRequired(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({ message: "Login required" });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.users.find((item) => item.id === payload.userId);
    if (!user) return res.status(401).json({ message: "User not found" });
    if (user.banned) return res.status(403).json({ message: "Account is banned" });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ message: "Invalid token" });
  }
}

function adminRequired(req, res, next) {
  if (req.user.role !== "admin") return res.status(403).json({ message: "Admin required" });
  next();
}

function pairId(a, b) {
  return [a, b].sort().join("__");
}

function friendshipOf(a, b) {
  return db.friendships.find((item) => {
    const ids = [item.userAId, item.userBId];
    return ids.includes(a) && ids.includes(b);
  });
}

function areFriends(a, b) {
  const friendship = friendshipOf(a, b);
  return Boolean(friendship && !(friendship.blockedBy || []).length);
}

function isBlocked(a, b) {
  const friendship = friendshipOf(a, b);
  return Boolean(friendship && (friendship.blockedBy || []).length);
}

function canPost(user) {
  return !user.mutedUntil || new Date(user.mutedUntil).getTime() <= Date.now();
}

function notify(userId, type, title, body, meta = {}) {
  const notification = {
    id: id(),
    userId,
    type,
    title,
    body,
    meta,
    read: false,
    createdAt: now()
  };
  db.notifications.push(notification);
  return notification;
}

function unreadCount(userId) {
  return db.messages.filter((message) => {
    if (message.deleted || message.senderId === userId || (message.readBy || []).includes(userId)) return false;
    if (message.conversationType === "direct") return message.conversationId.includes(userId);
    const group = db.groups.find((item) => item.id === message.conversationId);
    return group && group.memberIds.includes(userId);
  }).length;
}

function sendMessage({ sender, conversationType, conversationId, type, content, imageUrl, recipients }) {
  if (!canPost(sender)) {
    const error = new Error("Muted account");
    error.status = 403;
    throw error;
  }
  const message = {
    id: id(),
    conversationType,
    conversationId,
    senderId: sender.id,
    type: type || "text",
    content: content || "",
    imageUrl: imageUrl || "",
    readBy: [sender.id],
    deleted: false,
    createdAt: now()
  };
  db.messages.push(message);
  for (const userId of recipients) {
    if (userId === sender.id) continue;
    notify(userId, "message", "New message", `${sender.nickname || sender.username} sent a message`, {
      conversationType,
      conversationId,
      messageId: message.id
    });
    io.to(`user:${userId}`).emit("message:new", message);
  }
  saveDb();
  return message;
}

loadDb();

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use("/uploads", express.static(UPLOADS_DIR));
app.use("/admin", express.static(path.join(ROOT_DIR, "public/admin")));

app.get("/", (_req, res) => res.json({ name: "Local Chat App API", admin: "/admin", health: "/api/health" }));
app.get("/api/health", (_req, res) => res.json({ ok: true, time: now() }));

app.post("/api/uploads", authRequired, upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ message: "File required" });
  res.status(201).json({ url: `/uploads/${req.file.filename}` });
});

app.post("/api/auth/register", async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  if (!username || !password) return res.status(400).json({ message: "username and password required" });
  if (db.users.some((user) => user.username === username)) return res.status(409).json({ message: "Username exists" });

  const user = {
    id: id(),
    username,
    passwordHash: await bcrypt.hash(password, 10),
    role: "user",
    nickname: String(req.body.nickname || username).trim(),
    avatarUrl: "",
    bio: "",
    signature: "",
    status: "offline",
    lastOnlineAt: null,
    banned: false,
    mutedUntil: null,
    privacy: { allowSearch: true, showOnlineStatus: true },
    settings: { doNotDisturb: false },
    createdAt: now(),
    updatedAt: now()
  };
  db.users.push(user);
  saveDb();
  res.status(201).json({ token: tokenFor(user), user: publicUser(user) });
});

app.post("/api/auth/login", async (req, res) => {
  const user = db.users.find((item) => item.username === String(req.body.username || "").trim());
  if (!user || !(await bcrypt.compare(String(req.body.password || ""), user.passwordHash))) {
    return res.status(401).json({ message: "Wrong username or password" });
  }
  if (user.banned) return res.status(403).json({ message: "Account is banned" });
  user.status = "online";
  user.lastOnlineAt = now();
  user.updatedAt = now();
  saveDb();
  res.json({ token: tokenFor(user), user: publicUser(user) });
});

app.post("/api/auth/logout", authRequired, (req, res) => {
  req.user.status = "offline";
  req.user.lastOnlineAt = now();
  saveDb();
  res.json({ ok: true });
});

app.get("/api/me", authRequired, (req, res) => res.json({ user: publicUser(req.user), unreadCount: unreadCount(req.user.id) }));

app.patch("/api/me", authRequired, (req, res) => {
  for (const field of ["nickname", "avatarUrl", "bio", "signature"]) {
    if (req.body[field] !== undefined) req.user[field] = String(req.body[field]);
  }
  req.user.updatedAt = now();
  saveDb();
  res.json({ user: publicUser(req.user) });
});

app.patch("/api/me/settings", authRequired, (req, res) => {
  req.user.privacy = { ...req.user.privacy, ...(req.body.privacy || {}) };
  req.user.settings = { ...req.user.settings, ...(req.body.settings || {}) };
  req.user.updatedAt = now();
  saveDb();
  res.json({ user: publicUser(req.user) });
});

app.post("/api/me/password", authRequired, async (req, res) => {
  if (!(await bcrypt.compare(String(req.body.oldPassword || ""), req.user.passwordHash))) {
    return res.status(400).json({ message: "Wrong old password" });
  }
  req.user.passwordHash = await bcrypt.hash(String(req.body.newPassword || ""), 10);
  req.user.updatedAt = now();
  saveDb();
  res.json({ ok: true });
});

app.get("/api/users/search", authRequired, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const users = q
    ? db.users
      .filter((user) => user.id !== req.user.id && user.role !== "admin" && user.privacy?.allowSearch !== false)
      .filter((user) => user.username.toLowerCase().includes(q) || (user.nickname || "").toLowerCase().includes(q))
      .slice(0, 20)
      .map(publicUser)
    : [];
  res.json({ users });
});

app.post("/api/friends/requests", authRequired, (req, res) => {
  const target = db.users.find((user) => user.id === String(req.body.toUserId || "") && user.id !== req.user.id);
  if (!target) return res.status(404).json({ message: "User not found" });
  if (areFriends(req.user.id, target.id)) return res.status(409).json({ message: "Already friends" });
  if (isBlocked(req.user.id, target.id)) return res.status(403).json({ message: "Blocked relationship" });
  const existing = db.friendRequests.find((item) => item.fromUserId === req.user.id && item.toUserId === target.id && item.status === "pending");
  if (existing) return res.json({ request: existing });
  const request = {
    id: id(),
    fromUserId: req.user.id,
    toUserId: target.id,
    message: String(req.body.message || ""),
    status: "pending",
    createdAt: now(),
    handledAt: null
  };
  db.friendRequests.push(request);
  notify(target.id, "friend_request", "Friend request", `${req.user.nickname || req.user.username} wants to add you`, { requestId: request.id });
  io.to(`user:${target.id}`).emit("friend:request", request);
  saveDb();
  res.status(201).json({ request });
});

app.get("/api/friends/requests", authRequired, (_req, res) => {
  const requests = db.friendRequests.map((request) => ({
    ...request,
    fromUser: publicUser(db.users.find((user) => user.id === request.fromUserId)),
    toUser: publicUser(db.users.find((user) => user.id === request.toUserId))
  }));
  res.json({ requests });
});

app.post("/api/friends/requests/:id/accept", authRequired, (req, res) => {
  const request = db.friendRequests.find((item) => item.id === req.params.id && item.toUserId === req.user.id);
  if (!request || request.status !== "pending") return res.status(404).json({ message: "Pending request not found" });
  request.status = "accepted";
  request.handledAt = now();
  if (!friendshipOf(request.fromUserId, request.toUserId)) {
    db.friendships.push({ id: id(), userAId: request.fromUserId, userBId: request.toUserId, blockedBy: [], createdAt: now() });
  }
  notify(request.fromUserId, "friend_request", "Friend accepted", `${req.user.nickname || req.user.username} accepted your request`);
  saveDb();
  res.json({ request });
});

app.post("/api/friends/requests/:id/reject", authRequired, (req, res) => {
  const request = db.friendRequests.find((item) => item.id === req.params.id && item.toUserId === req.user.id);
  if (!request || request.status !== "pending") return res.status(404).json({ message: "Pending request not found" });
  request.status = "rejected";
  request.handledAt = now();
  saveDb();
  res.json({ request });
});

app.get("/api/friends", authRequired, (req, res) => {
  const friends = db.friendships
    .filter((item) => [item.userAId, item.userBId].includes(req.user.id))
    .map((item) => {
      const friendId = item.userAId === req.user.id ? item.userBId : item.userAId;
      return { friendshipId: item.id, blocked: (item.blockedBy || []).includes(req.user.id), user: publicUser(db.users.find((user) => user.id === friendId)) };
    })
    .filter((item) => item.user);
  res.json({ friends });
});

app.delete("/api/friends/:userId", authRequired, (req, res) => {
  db.friendships = db.friendships.filter((item) => {
    const ids = [item.userAId, item.userBId];
    return !(ids.includes(req.user.id) && ids.includes(req.params.userId));
  });
  saveDb();
  res.json({ ok: true });
});

app.post("/api/friends/:userId/block", authRequired, (req, res) => {
  let friendship = friendshipOf(req.user.id, req.params.userId);
  if (!friendship) {
    friendship = { id: id(), userAId: req.user.id, userBId: req.params.userId, blockedBy: [], createdAt: now() };
    db.friendships.push(friendship);
  }
  friendship.blockedBy = Array.from(new Set([...(friendship.blockedBy || []), req.user.id]));
  saveDb();
  res.json({ friendship });
});

app.post("/api/friends/:userId/unblock", authRequired, (req, res) => {
  const friendship = friendshipOf(req.user.id, req.params.userId);
  if (!friendship) return res.status(404).json({ message: "Relationship not found" });
  friendship.blockedBy = (friendship.blockedBy || []).filter((userId) => userId !== req.user.id);
  saveDb();
  res.json({ friendship });
});

app.get("/api/messages/direct/:friendId", authRequired, (req, res) => {
  if (!areFriends(req.user.id, req.params.friendId)) return res.status(403).json({ message: "Friends only" });
  const conversationId = pairId(req.user.id, req.params.friendId);
  res.json({ conversationId, messages: db.messages.filter((item) => item.conversationType === "direct" && item.conversationId === conversationId && !item.deleted).slice(-100) });
});

app.post("/api/messages/direct/:friendId", authRequired, (req, res) => {
  if (!areFriends(req.user.id, req.params.friendId)) return res.status(403).json({ message: "Friends only" });
  try {
    const message = sendMessage({
      sender: req.user,
      conversationType: "direct",
      conversationId: pairId(req.user.id, req.params.friendId),
      type: req.body.type,
      content: req.body.content,
      imageUrl: req.body.imageUrl,
      recipients: [req.params.friendId]
    });
    res.status(201).json({ message });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
});

app.post("/api/messages/direct/:friendId/read", authRequired, (req, res) => {
  const conversationId = pairId(req.user.id, req.params.friendId);
  for (const message of db.messages) {
    if (message.conversationType === "direct" && message.conversationId === conversationId) {
      message.readBy = Array.from(new Set([...(message.readBy || []), req.user.id]));
    }
  }
  saveDb();
  res.json({ unreadCount: unreadCount(req.user.id) });
});

app.post("/api/groups", authRequired, (req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name) return res.status(400).json({ message: "Group name required" });
  const memberIds = Array.from(new Set([req.user.id, ...(req.body.memberIds || [])]));
  const group = { id: id(), name, ownerId: req.user.id, notice: String(req.body.notice || ""), memberIds, adminIds: [req.user.id], mutedUserIds: [], createdAt: now(), updatedAt: now() };
  db.groups.push(group);
  for (const userId of memberIds) {
    if (userId !== req.user.id) notify(userId, "group", "Group invite", `You were invited to ${group.name}`, { groupId: group.id });
  }
  saveDb();
  res.status(201).json({ group });
});

app.get("/api/groups", authRequired, (req, res) => res.json({ groups: db.groups.filter((group) => group.memberIds.includes(req.user.id)) }));

app.patch("/api/groups/:id", authRequired, (req, res) => {
  const group = db.groups.find((item) => item.id === req.params.id);
  if (!group) return res.status(404).json({ message: "Group not found" });
  if (!group.adminIds.includes(req.user.id)) return res.status(403).json({ message: "Group admin required" });
  if (req.body.name !== undefined) group.name = String(req.body.name);
  if (req.body.notice !== undefined) group.notice = String(req.body.notice);
  group.updatedAt = now();
  saveDb();
  res.json({ group });
});

app.post("/api/groups/:id/members", authRequired, (req, res) => {
  const group = db.groups.find((item) => item.id === req.params.id);
  if (!group) return res.status(404).json({ message: "Group not found" });
  if (!group.adminIds.includes(req.user.id)) return res.status(403).json({ message: "Group admin required" });
  group.memberIds = Array.from(new Set([...group.memberIds, ...(req.body.memberIds || [])]));
  group.updatedAt = now();
  saveDb();
  res.json({ group });
});

app.delete("/api/groups/:id/members/:userId", authRequired, (req, res) => {
  const group = db.groups.find((item) => item.id === req.params.id);
  if (!group) return res.status(404).json({ message: "Group not found" });
  if (req.params.userId !== req.user.id && !group.adminIds.includes(req.user.id)) return res.status(403).json({ message: "Group admin required" });
  group.memberIds = group.memberIds.filter((userId) => userId !== req.params.userId);
  group.adminIds = group.adminIds.filter((userId) => userId !== req.params.userId);
  group.updatedAt = now();
  saveDb();
  res.json({ group });
});

app.get("/api/messages/groups/:groupId", authRequired, (req, res) => {
  const group = db.groups.find((item) => item.id === req.params.groupId);
  if (!group || !group.memberIds.includes(req.user.id)) return res.status(404).json({ message: "Group not found" });
  res.json({ messages: db.messages.filter((item) => item.conversationType === "group" && item.conversationId === group.id && !item.deleted).slice(-100) });
});

app.post("/api/messages/groups/:groupId", authRequired, (req, res) => {
  const group = db.groups.find((item) => item.id === req.params.groupId);
  if (!group || !group.memberIds.includes(req.user.id)) return res.status(404).json({ message: "Group not found" });
  if (group.mutedUserIds.includes(req.user.id)) return res.status(403).json({ message: "Muted in group" });
  try {
    const message = sendMessage({ sender: req.user, conversationType: "group", conversationId: group.id, type: req.body.type, content: req.body.content, imageUrl: req.body.imageUrl, recipients: group.memberIds });
    io.to(`group:${group.id}`).emit("message:new", message);
    res.status(201).json({ message });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
});

app.post("/api/messages/groups/:groupId/read", authRequired, (req, res) => {
  for (const message of db.messages) {
    if (message.conversationType === "group" && message.conversationId === req.params.groupId) {
      message.readBy = Array.from(new Set([...(message.readBy || []), req.user.id]));
    }
  }
  saveDb();
  res.json({ unreadCount: unreadCount(req.user.id) });
});

app.post("/api/moments", authRequired, (req, res) => {
  if (!canPost(req.user)) return res.status(403).json({ message: "Muted account" });
  const moment = { id: id(), userId: req.user.id, text: String(req.body.text || ""), imageUrls: Array.isArray(req.body.imageUrls) ? req.body.imageUrls : [], likes: [], comments: [], deleted: false, createdAt: now() };
  db.moments.push(moment);
  saveDb();
  res.status(201).json({ moment });
});

app.get("/api/moments/feed", authRequired, (req, res) => {
  const friendIds = db.friendships
    .filter((item) => [item.userAId, item.userBId].includes(req.user.id))
    .flatMap((item) => [item.userAId, item.userBId])
    .filter((userId) => userId !== req.user.id);
  const visible = new Set([req.user.id, ...friendIds]);
  const moments = db.moments
    .filter((moment) => visible.has(moment.userId) && !moment.deleted)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((moment) => ({ ...moment, user: publicUser(db.users.find((user) => user.id === moment.userId)) }));
  res.json({ moments });
});

app.post("/api/moments/:id/like", authRequired, (req, res) => {
  const moment = db.moments.find((item) => item.id === req.params.id && !item.deleted);
  if (!moment) return res.status(404).json({ message: "Moment not found" });
  moment.likes = moment.likes.includes(req.user.id) ? moment.likes.filter((userId) => userId !== req.user.id) : [...moment.likes, req.user.id];
  saveDb();
  res.json({ moment });
});

app.post("/api/moments/:id/comments", authRequired, (req, res) => {
  const moment = db.moments.find((item) => item.id === req.params.id && !item.deleted);
  if (!moment) return res.status(404).json({ message: "Moment not found" });
  const comment = { id: id(), userId: req.user.id, text: String(req.body.text || ""), createdAt: now() };
  moment.comments.push(comment);
  saveDb();
  res.status(201).json({ comment });
});

app.delete("/api/moments/:id", authRequired, (req, res) => {
  const moment = db.moments.find((item) => item.id === req.params.id);
  if (!moment) return res.status(404).json({ message: "Moment not found" });
  if (moment.userId !== req.user.id && req.user.role !== "admin") return res.status(403).json({ message: "Forbidden" });
  moment.deleted = true;
  saveDb();
  res.json({ ok: true });
});

app.get("/api/search", authRequired, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  if (!q) return res.json({ friends: [], groups: [], messages: [], moments: [] });
  const friendIds = db.friendships
    .filter((item) => [item.userAId, item.userBId].includes(req.user.id))
    .flatMap((item) => [item.userAId, item.userBId])
    .filter((userId) => userId !== req.user.id);
  const groups = db.groups.filter((group) => group.memberIds.includes(req.user.id));
  const groupIds = groups.map((group) => group.id);
  res.json({
    friends: db.users.filter((user) => friendIds.includes(user.id) && `${user.username} ${user.nickname}`.toLowerCase().includes(q)).map(publicUser),
    groups: groups.filter((group) => group.name.toLowerCase().includes(q)),
    messages: db.messages.filter((message) => !message.deleted && String(message.content || "").toLowerCase().includes(q) && (message.conversationId.includes(req.user.id) || groupIds.includes(message.conversationId))).slice(-50),
    moments: db.moments.filter((moment) => !moment.deleted && String(moment.text || "").toLowerCase().includes(q))
  });
});

app.get("/api/notifications", authRequired, (req, res) => res.json({ notifications: db.notifications.filter((item) => item.userId === req.user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }));

app.post("/api/notifications/read", authRequired, (req, res) => {
  const ids = req.body.ids || [];
  for (const notification of db.notifications) {
    if (notification.userId === req.user.id && (!ids.length || ids.includes(notification.id))) notification.read = true;
  }
  saveDb();
  res.json({ ok: true });
});

app.get("/api/admin/stats", authRequired, adminRequired, (_req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  res.json({
    registeredUsers: db.users.filter((user) => user.role === "user").length,
    onlineUsers: db.users.filter((user) => user.status === "online").length,
    messages: db.messages.length,
    todayMessages: db.messages.filter((message) => message.createdAt.startsWith(today)).length,
    activeUsers: new Set(db.messages.map((message) => message.senderId)).size,
    bannedUsers: db.users.filter((user) => user.banned).length,
    deletedMoments: db.moments.filter((moment) => moment.deleted).length,
    groups: db.groups.length
  });
});

app.get("/api/admin/users", authRequired, adminRequired, (_req, res) => res.json({ users: db.users.map(publicUser) }));

app.patch("/api/admin/users/:id", authRequired, adminRequired, (req, res) => {
  const user = db.users.find((item) => item.id === req.params.id);
  if (!user) return res.status(404).json({ message: "User not found" });
  if (user.role === "admin" && user.id !== req.user.id) return res.status(403).json({ message: "Cannot edit another admin" });
  if (req.body.banned !== undefined) user.banned = Boolean(req.body.banned);
  if (req.body.mutedMinutes !== undefined) {
    const minutes = Number(req.body.mutedMinutes);
    user.mutedUntil = minutes > 0 ? new Date(Date.now() + minutes * 60 * 1000).toISOString() : null;
  }
  user.updatedAt = now();
  saveDb();
  res.json({ user: publicUser(user) });
});

app.get("/api/admin/messages", authRequired, adminRequired, (req, res) => {
  const limit = Math.min(Number(req.query.limit || 100), 500);
  const messages = db.messages.slice(-limit).reverse().map((message) => ({ ...message, sender: publicUser(db.users.find((user) => user.id === message.senderId)) }));
  res.json({ messages });
});

app.delete("/api/admin/messages/:id", authRequired, adminRequired, (req, res) => {
  const message = db.messages.find((item) => item.id === req.params.id);
  if (!message) return res.status(404).json({ message: "Message not found" });
  message.deleted = true;
  saveDb();
  res.json({ ok: true });
});

app.get("/api/admin/moments", authRequired, adminRequired, (_req, res) => {
  res.json({ moments: db.moments.slice().reverse().map((moment) => ({ ...moment, user: publicUser(db.users.find((user) => user.id === moment.userId)) })) });
});

app.get("/api/admin/groups", authRequired, adminRequired, (_req, res) => res.json({ groups: db.groups }));

app.post("/api/admin/backup", authRequired, adminRequired, (_req, res) => {
  const backupPath = path.join(DATA_DIR, `chat-data-backup-${Date.now()}.json`);
  fs.copyFileSync(DATA_FILE, backupPath);
  res.json({ ok: true, file: backupPath });
});

io.use((socket, next) => {
  try {
    const payload = jwt.verify(socket.handshake.auth?.token || "", JWT_SECRET);
    const user = db.users.find((item) => item.id === payload.userId);
    if (!user || user.banned) return next(new Error("Invalid login"));
    socket.user = user;
    next();
  } catch {
    next(new Error("Invalid token"));
  }
});

io.on("connection", (socket) => {
  socket.join(`user:${socket.user.id}`);
  for (const group of db.groups.filter((item) => item.memberIds.includes(socket.user.id))) {
    socket.join(`group:${group.id}`);
  }
  socket.user.status = "online";
  socket.user.lastOnlineAt = now();
  saveDb();
  socket.broadcast.emit("user:status", { userId: socket.user.id, status: "online" });

  socket.on("disconnect", () => {
    socket.user.status = "offline";
    socket.user.lastOnlineAt = now();
    saveDb();
    socket.broadcast.emit("user:status", { userId: socket.user.id, status: "offline", lastOnlineAt: socket.user.lastOnlineAt });
  });
});

server.listen(PORT, () => {
  console.log(`Local chat API: http://localhost:${PORT}`);
  console.log(`Admin console: http://localhost:${PORT}/admin`);
  console.log(`Default admin: ${ADMIN_USERNAME} / ${ADMIN_PASSWORD}`);
});
