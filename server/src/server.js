const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const { Server } = require("socket.io");

const config = require("./config");
const {
  load,
  save,
  getData,
  publicUser,
  directConversationId,
  findFriendship,
  areFriends,
  isBlocked,
  notify,
  now,
  uuid
} = require("./store");
const { signToken, authRequired, adminRequired } = require("./auth");

load();
fs.mkdirSync(config.uploadsDir, { recursive: true });

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*"
  }
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, config.uploadsDir),
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${uuid()}${path.extname(file.originalname)}`)
  }),
  limits: {
    fileSize: 5 * 1024 * 1024
  }
});

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use("/uploads", express.static(config.uploadsDir));
app.use("/admin", express.static(path.join(__dirname, "..", "..", "public", "admin")));

function requireFields(body, fields) {
  const missing = fields.filter((field) => !String(body[field] || "").trim());
  return missing.length ? `缺少字段：${missing.join(", ")}` : null;
}

function canSend(user) {
  return !user.mutedUntil || new Date(user.mutedUntil).getTime() <= Date.now();
}

function unreadCountFor(userId) {
  return getData().messages.filter((message) => {
    if (message.deleted) return false;
    if (message.senderId === userId) return false;
    if ((message.readBy || []).includes(userId)) return false;

    if (message.conversationType === "direct") {
      return message.conversationId.includes(userId);
    }

    const group = getData().groups.find((item) => item.id === message.conversationId);
    return group && group.memberIds.includes(userId);
  }).length;
}

function emitToUser(userId, event, payload) {
  io.to(`user:${userId}`).emit(event, payload);
}

function sendMessage({ sender, conversationType, conversationId, type, content, imageUrl, recipients }) {
  if (!canSend(sender)) {
    const error = new Error("账号正在禁言中，暂时不能发消息");
    error.status = 403;
    throw error;
  }

  const message = {
    id: uuid(),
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

  getData().messages.push(message);

  for (const userId of recipients) {
    if (userId !== sender.id) {
      notify(userId, "message", "新消息", `${sender.nickname || sender.username} 发来一条消息`, {
        conversationType,
        conversationId,
        messageId: message.id
      });
      emitToUser(userId, "message:new", message);
    }
  }

  save();
  return message;
}

app.get("/", (_req, res) => {
  res.json({
    name: "Local Chat App API",
    admin: "/admin",
    health: "/api/health"
  });
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, time: now() });
});

app.post("/api/uploads", authRequired, upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ message: "请选择文件" });
  res.status(201).json({ url: `/uploads/${req.file.filename}` });
});

app.post("/api/auth/register", async (req, res) => {
  const message = requireFields(req.body, ["username", "password"]);
  if (message) return res.status(400).json({ message });

  const username = String(req.body.username).trim();
  const data = getData();
  if (data.users.some((user) => user.username === username)) {
    return res.status(409).json({ message: "用户名已存在" });
  }

  const user = {
    id: uuid(),
    username,
    passwordHash: await bcrypt.hash(String(req.body.password), 10),
    role: "user",
    nickname: String(req.body.nickname || username).trim(),
    avatarUrl: "",
    bio: "",
    signature: "",
    status: "offline",
    lastOnlineAt: null,
    banned: false,
    mutedUntil: null,
    privacy: {
      allowSearch: true,
      showOnlineStatus: true
    },
    settings: {
      doNotDisturb: false
    },
    createdAt: now(),
    updatedAt: now()
  };

  data.users.push(user);
  save();
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

app.post("/api/auth/login", async (req, res) => {
  const message = requireFields(req.body, ["username", "password"]);
  if (message) return res.status(400).json({ message });

  const user = getData().users.find((item) => item.username === String(req.body.username).trim());
  if (!user || !(await bcrypt.compare(String(req.body.password), user.passwordHash))) {
    return res.status(401).json({ message: "用户名或密码错误" });
  }
  if (user.banned) return res.status(403).json({ message: "账号已被封禁" });

  user.status = "online";
  user.lastOnlineAt = now();
  user.updatedAt = now();
  save();
  res.json({ token: signToken(user), user: publicUser(user) });
});

app.post("/api/auth/logout", authRequired, (req, res) => {
  req.user.status = "offline";
  req.user.lastOnlineAt = now();
  save();
  res.json({ ok: true });
});

app.get("/api/me", authRequired, (req, res) => {
  res.json({ user: req.safeUser, unreadCount: unreadCountFor(req.user.id) });
});

app.patch("/api/me", authRequired, (req, res) => {
  const allowed = ["nickname", "avatarUrl", "bio", "signature"];
  for (const field of allowed) {
    if (req.body[field] !== undefined) req.user[field] = String(req.body[field]);
  }
  req.user.updatedAt = now();
  save();
  res.json({ user: publicUser(req.user) });
});

app.patch("/api/me/settings", authRequired, (req, res) => {
  req.user.privacy = {
    ...req.user.privacy,
    ...(req.body.privacy || {})
  };
  req.user.settings = {
    ...req.user.settings,
    ...(req.body.settings || {})
  };
  req.user.updatedAt = now();
  save();
  res.json({ user: publicUser(req.user) });
});

app.post("/api/me/password", authRequired, async (req, res) => {
  const message = requireFields(req.body, ["oldPassword", "newPassword"]);
  if (message) return res.status(400).json({ message });
  if (!(await bcrypt.compare(String(req.body.oldPassword), req.user.passwordHash))) {
    return res.status(400).json({ message: "旧密码不正确" });
  }
  req.user.passwordHash = await bcrypt.hash(String(req.body.newPassword), 10);
  req.user.updatedAt = now();
  save();
  res.json({ ok: true });
});

app.get("/api/users/search", authRequired, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  if (!q) return res.json({ users: [] });
  const users = getData().users
    .filter((user) => user.id !== req.user.id)
    .filter((user) => user.role !== "admin")
    .filter((user) => user.privacy?.allowSearch !== false)
    .filter((user) => user.username.toLowerCase().includes(q) || (user.nickname || "").toLowerCase().includes(q))
    .slice(0, 20)
    .map(publicUser);
  res.json({ users });
});

app.post("/api/friends/requests", authRequired, (req, res) => {
  const toUserId = String(req.body.toUserId || "");
  const data = getData();
  const target = data.users.find((user) => user.id === toUserId && user.id !== req.user.id);
  if (!target) return res.status(404).json({ message: "用户不存在" });
  if (areFriends(req.user.id, target.id)) return res.status(409).json({ message: "已经是好友" });
  if (isBlocked(req.user.id, target.id)) return res.status(403).json({ message: "双方存在拉黑关系，不能添加好友" });

  const existing = data.friendRequests.find((request) => (
    request.fromUserId === req.user.id &&
    request.toUserId === target.id &&
    request.status === "pending"
  ));
  if (existing) return res.json({ request: existing });

  const request = {
    id: uuid(),
    fromUserId: req.user.id,
    toUserId: target.id,
    message: String(req.body.message || ""),
    status: "pending",
    createdAt: now(),
    handledAt: null
  };
  data.friendRequests.push(request);
  notify(target.id, "friend_request", "新的好友申请", `${req.user.nickname || req.user.username} 请求添加你为好友`, {
    requestId: request.id
  });
  emitToUser(target.id, "friend:request", request);
  save();
  res.status(201).json({ request });
});

app.get("/api/friends/requests", authRequired, (req, res) => {
  const data = getData();
  const requests = data.friendRequests
    .filter((request) => request.toUserId === req.user.id || request.fromUserId === req.user.id)
    .map((request) => ({
      ...request,
      fromUser: publicUser(data.users.find((user) => user.id === request.fromUserId)),
      toUser: publicUser(data.users.find((user) => user.id === request.toUserId))
    }));
  res.json({ requests });
});

app.post("/api/friends/requests/:id/accept", authRequired, (req, res) => {
  const data = getData();
  const request = data.friendRequests.find((item) => item.id === req.params.id && item.toUserId === req.user.id);
  if (!request) return res.status(404).json({ message: "好友申请不存在" });
  if (request.status !== "pending") return res.status(409).json({ message: "好友申请已处理" });

  request.status = "accepted";
  request.handledAt = now();
  if (!findFriendship(request.fromUserId, request.toUserId)) {
    data.friendships.push({
      id: uuid(),
      userAId: request.fromUserId,
      userBId: request.toUserId,
      blockedBy: [],
      createdAt: now()
    });
  }
  notify(request.fromUserId, "friend_request", "好友申请已通过", `${req.user.nickname || req.user.username} 已通过你的好友申请`);
  save();
  res.json({ request });
});

app.post("/api/friends/requests/:id/reject", authRequired, (req, res) => {
  const request = getData().friendRequests.find((item) => item.id === req.params.id && item.toUserId === req.user.id);
  if (!request) return res.status(404).json({ message: "好友申请不存在" });
  if (request.status !== "pending") return res.status(409).json({ message: "好友申请已处理" });
  request.status = "rejected";
  request.handledAt = now();
  save();
  res.json({ request });
});

app.get("/api/friends", authRequired, (req, res) => {
  const data = getData();
  const friends = data.friendships
    .filter((friendship) => [friendship.userAId, friendship.userBId].includes(req.user.id))
    .map((friendship) => {
      const friendId = friendship.userAId === req.user.id ? friendship.userBId : friendship.userAId;
      return {
        friendshipId: friendship.id,
        blocked: (friendship.blockedBy || []).includes(req.user.id),
        user: publicUser(data.users.find((user) => user.id === friendId))
      };
    })
    .filter((item) => item.user);
  res.json({ friends });
});

app.delete("/api/friends/:userId", authRequired, (req, res) => {
  const data = getData();
  data.friendships = data.friendships.filter((friendship) => {
    const ids = [friendship.userAId, friendship.userBId];
    return !(ids.includes(req.user.id) && ids.includes(req.params.userId));
  });
  save();
  res.json({ ok: true });
});

app.post("/api/friends/:userId/block", authRequired, (req, res) => {
  let friendship = findFriendship(req.user.id, req.params.userId);
  if (!friendship) {
    friendship = {
      id: uuid(),
      userAId: req.user.id,
      userBId: req.params.userId,
      blockedBy: [],
      createdAt: now()
    };
    getData().friendships.push(friendship);
  }
  friendship.blockedBy = Array.from(new Set([...(friendship.blockedBy || []), req.user.id]));
  save();
  res.json({ friendship });
});

app.post("/api/friends/:userId/unblock", authRequired, (req, res) => {
  const friendship = findFriendship(req.user.id, req.params.userId);
  if (!friendship) return res.status(404).json({ message: "关系不存在" });
  friendship.blockedBy = (friendship.blockedBy || []).filter((userId) => userId !== req.user.id);
  save();
  res.json({ friendship });
});

app.get("/api/messages/direct/:friendId", authRequired, (req, res) => {
  if (!areFriends(req.user.id, req.params.friendId)) return res.status(403).json({ message: "只有好友之间可以查看聊天记录" });
  const conversationId = directConversationId(req.user.id, req.params.friendId);
  const messages = getData().messages
    .filter((message) => message.conversationType === "direct" && message.conversationId === conversationId && !message.deleted)
    .slice(-100);
  res.json({ conversationId, messages });
});

app.post("/api/messages/direct/:friendId", authRequired, (req, res) => {
  if (!areFriends(req.user.id, req.params.friendId)) return res.status(403).json({ message: "只有好友之间可以发消息" });
  const friend = getData().users.find((user) => user.id === req.params.friendId);
  if (!friend) return res.status(404).json({ message: "好友不存在" });

  try {
    const message = sendMessage({
      sender: req.user,
      conversationType: "direct",
      conversationId: directConversationId(req.user.id, friend.id),
      type: req.body.type,
      content: req.body.content,
      imageUrl: req.body.imageUrl,
      recipients: [friend.id]
    });
    res.status(201).json({ message });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
});

app.post("/api/messages/direct/:friendId/read", authRequired, (req, res) => {
  const conversationId = directConversationId(req.user.id, req.params.friendId);
  for (const message of getData().messages) {
    if (message.conversationType === "direct" && message.conversationId === conversationId) {
      message.readBy = Array.from(new Set([...(message.readBy || []), req.user.id]));
    }
  }
  save();
  res.json({ unreadCount: unreadCountFor(req.user.id) });
});

app.post("/api/groups", authRequired, (req, res) => {
  const message = requireFields(req.body, ["name"]);
  if (message) return res.status(400).json({ message });

  const memberIds = Array.from(new Set([req.user.id, ...(req.body.memberIds || [])]));
  const group = {
    id: uuid(),
    name: String(req.body.name).trim(),
    ownerId: req.user.id,
    notice: String(req.body.notice || ""),
    memberIds,
    adminIds: [req.user.id],
    mutedUserIds: [],
    createdAt: now(),
    updatedAt: now()
  };

  getData().groups.push(group);
  for (const userId of memberIds) {
    if (userId !== req.user.id) notify(userId, "group", "你被邀请进群", `${req.user.nickname || req.user.username} 邀请你加入 ${group.name}`, { groupId: group.id });
  }
  save();
  res.status(201).json({ group });
});

app.get("/api/groups", authRequired, (req, res) => {
  const groups = getData().groups.filter((group) => group.memberIds.includes(req.user.id));
  res.json({ groups });
});

app.patch("/api/groups/:id", authRequired, (req, res) => {
  const group = getData().groups.find((item) => item.id === req.params.id);
  if (!group) return res.status(404).json({ message: "群聊不存在" });
  if (!group.adminIds.includes(req.user.id)) return res.status(403).json({ message: "需要群管理员权限" });
  if (req.body.name !== undefined) group.name = String(req.body.name);
  if (req.body.notice !== undefined) group.notice = String(req.body.notice);
  group.updatedAt = now();
  save();
  res.json({ group });
});

app.post("/api/groups/:id/members", authRequired, (req, res) => {
  const group = getData().groups.find((item) => item.id === req.params.id);
  if (!group) return res.status(404).json({ message: "群聊不存在" });
  if (!group.adminIds.includes(req.user.id)) return res.status(403).json({ message: "需要群管理员权限" });
  group.memberIds = Array.from(new Set([...group.memberIds, ...(req.body.memberIds || [])]));
  group.updatedAt = now();
  save();
  res.json({ group });
});

app.delete("/api/groups/:id/members/:userId", authRequired, (req, res) => {
  const group = getData().groups.find((item) => item.id === req.params.id);
  if (!group) return res.status(404).json({ message: "群聊不存在" });
  if (req.params.userId !== req.user.id && !group.adminIds.includes(req.user.id)) {
    return res.status(403).json({ message: "需要群管理员权限" });
  }
  group.memberIds = group.memberIds.filter((userId) => userId !== req.params.userId);
  group.adminIds = group.adminIds.filter((userId) => userId !== req.params.userId);
  group.updatedAt = now();
  save();
  res.json({ group });
});

app.get("/api/messages/groups/:groupId", authRequired, (req, res) => {
  const group = getData().groups.find((item) => item.id === req.params.groupId);
  if (!group || !group.memberIds.includes(req.user.id)) return res.status(404).json({ message: "群聊不存在" });
  const messages = getData().messages
    .filter((message) => message.conversationType === "group" && message.conversationId === group.id && !message.deleted)
    .slice(-100);
  res.json({ messages });
});

app.post("/api/messages/groups/:groupId", authRequired, (req, res) => {
  const group = getData().groups.find((item) => item.id === req.params.groupId);
  if (!group || !group.memberIds.includes(req.user.id)) return res.status(404).json({ message: "群聊不存在" });
  if (group.mutedUserIds.includes(req.user.id)) return res.status(403).json({ message: "你在该群已被禁言" });

  try {
    const message = sendMessage({
      sender: req.user,
      conversationType: "group",
      conversationId: group.id,
      type: req.body.type,
      content: req.body.content,
      imageUrl: req.body.imageUrl,
      recipients: group.memberIds
    });
    io.to(`group:${group.id}`).emit("message:new", message);
    res.status(201).json({ message });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
});

app.post("/api/messages/groups/:groupId/read", authRequired, (req, res) => {
  for (const message of getData().messages) {
    if (message.conversationType === "group" && message.conversationId === req.params.groupId) {
      message.readBy = Array.from(new Set([...(message.readBy || []), req.user.id]));
    }
  }
  save();
  res.json({ unreadCount: unreadCountFor(req.user.id) });
});

app.post("/api/moments", authRequired, (req, res) => {
  if (!canSend(req.user)) return res.status(403).json({ message: "账号正在禁言中，暂时不能发布动态" });
  const moment = {
    id: uuid(),
    userId: req.user.id,
    text: String(req.body.text || ""),
    imageUrls: Array.isArray(req.body.imageUrls) ? req.body.imageUrls : [],
    likes: [],
    comments: [],
    deleted: false,
    createdAt: now()
  };
  getData().moments.push(moment);
  save();
  res.status(201).json({ moment });
});

app.get("/api/moments/feed", authRequired, (req, res) => {
  const data = getData();
  const friendIds = data.friendships
    .filter((friendship) => [friendship.userAId, friendship.userBId].includes(req.user.id))
    .flatMap((friendship) => [friendship.userAId, friendship.userBId])
    .filter((userId) => userId !== req.user.id);
  const visibleIds = new Set([req.user.id, ...friendIds]);
  const moments = data.moments
    .filter((moment) => visibleIds.has(moment.userId) && !moment.deleted)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((moment) => ({
      ...moment,
      user: publicUser(data.users.find((user) => user.id === moment.userId))
    }));
  res.json({ moments });
});

app.post("/api/moments/:id/like", authRequired, (req, res) => {
  const moment = getData().moments.find((item) => item.id === req.params.id && !item.deleted);
  if (!moment) return res.status(404).json({ message: "动态不存在" });
  const liked = moment.likes.includes(req.user.id);
  moment.likes = liked ? moment.likes.filter((userId) => userId !== req.user.id) : [...moment.likes, req.user.id];
  save();
  res.json({ moment });
});

app.post("/api/moments/:id/comments", authRequired, (req, res) => {
  const moment = getData().moments.find((item) => item.id === req.params.id && !item.deleted);
  if (!moment) return res.status(404).json({ message: "动态不存在" });
  const comment = {
    id: uuid(),
    userId: req.user.id,
    text: String(req.body.text || ""),
    createdAt: now()
  };
  moment.comments.push(comment);
  save();
  res.status(201).json({ comment });
});

app.delete("/api/moments/:id", authRequired, (req, res) => {
  const moment = getData().moments.find((item) => item.id === req.params.id);
  if (!moment) return res.status(404).json({ message: "动态不存在" });
  if (moment.userId !== req.user.id && req.user.role !== "admin") return res.status(403).json({ message: "不能删除别人的动态" });
  moment.deleted = true;
  save();
  res.json({ ok: true });
});

app.get("/api/search", authRequired, (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  if (!q) return res.json({ friends: [], groups: [], messages: [], moments: [] });
  const data = getData();
  const friendIds = data.friendships
    .filter((friendship) => [friendship.userAId, friendship.userBId].includes(req.user.id))
    .flatMap((friendship) => [friendship.userAId, friendship.userBId])
    .filter((userId) => userId !== req.user.id);
  const friendIdSet = new Set(friendIds);
  const groupIds = data.groups.filter((group) => group.memberIds.includes(req.user.id)).map((group) => group.id);

  res.json({
    friends: data.users.filter((user) => friendIdSet.has(user.id)).filter((user) => `${user.username} ${user.nickname}`.toLowerCase().includes(q)).map(publicUser),
    groups: data.groups.filter((group) => groupIds.includes(group.id) && group.name.toLowerCase().includes(q)),
    messages: data.messages.filter((message) => {
      if (message.deleted) return false;
      if (!String(message.content || "").toLowerCase().includes(q)) return false;
      if (message.conversationType === "group") return groupIds.includes(message.conversationId);
      return message.conversationId.includes(req.user.id);
    }).slice(-50),
    moments: data.moments.filter((moment) => !moment.deleted && String(moment.text || "").toLowerCase().includes(q))
  });
});

app.get("/api/notifications", authRequired, (req, res) => {
  const notifications = getData().notifications
    .filter((notification) => notification.userId === req.user.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ notifications });
});

app.post("/api/notifications/read", authRequired, (req, res) => {
  const ids = req.body.ids || [];
  for (const notification of getData().notifications) {
    if (notification.userId === req.user.id && (!ids.length || ids.includes(notification.id))) {
      notification.read = true;
    }
  }
  save();
  res.json({ ok: true });
});

app.get("/api/admin/stats", authRequired, adminRequired, (_req, res) => {
  const data = getData();
  const today = new Date().toISOString().slice(0, 10);
  res.json({
    registeredUsers: data.users.filter((user) => user.role === "user").length,
    onlineUsers: data.users.filter((user) => user.status === "online").length,
    messages: data.messages.length,
    todayMessages: data.messages.filter((message) => message.createdAt.startsWith(today)).length,
    activeUsers: new Set(data.messages.map((message) => message.senderId)).size,
    bannedUsers: data.users.filter((user) => user.banned).length,
    deletedMoments: data.moments.filter((moment) => moment.deleted).length,
    groups: data.groups.length
  });
});

app.get("/api/admin/users", authRequired, adminRequired, (_req, res) => {
  res.json({ users: getData().users.map(publicUser) });
});

app.patch("/api/admin/users/:id", authRequired, adminRequired, (req, res) => {
  const user = getData().users.find((item) => item.id === req.params.id);
  if (!user) return res.status(404).json({ message: "用户不存在" });
  if (user.role === "admin" && user.id !== req.user.id) return res.status(403).json({ message: "不能修改其他管理员" });
  if (req.body.banned !== undefined) user.banned = Boolean(req.body.banned);
  if (req.body.mutedMinutes !== undefined) {
    const minutes = Number(req.body.mutedMinutes);
    user.mutedUntil = minutes > 0 ? new Date(Date.now() + minutes * 60 * 1000).toISOString() : null;
  }
  user.updatedAt = now();
  save();
  res.json({ user: publicUser(user) });
});

app.get("/api/admin/messages", authRequired, adminRequired, (req, res) => {
  const limit = Math.min(Number(req.query.limit || 100), 500);
  const messages = getData().messages
    .slice(-limit)
    .reverse()
    .map((message) => ({
      ...message,
      sender: publicUser(getData().users.find((user) => user.id === message.senderId))
    }));
  res.json({ messages });
});

app.delete("/api/admin/messages/:id", authRequired, adminRequired, (req, res) => {
  const message = getData().messages.find((item) => item.id === req.params.id);
  if (!message) return res.status(404).json({ message: "消息不存在" });
  message.deleted = true;
  save();
  res.json({ ok: true });
});

app.get("/api/admin/moments", authRequired, adminRequired, (_req, res) => {
  const moments = getData().moments
    .slice()
    .reverse()
    .map((moment) => ({
      ...moment,
      user: publicUser(getData().users.find((user) => user.id === moment.userId))
    }));
  res.json({ moments });
});

app.get("/api/admin/groups", authRequired, adminRequired, (_req, res) => {
  res.json({ groups: getData().groups });
});

app.post("/api/admin/backup", authRequired, adminRequired, (_req, res) => {
  const backupName = `chat-data-backup-${Date.now()}.json`;
  const backupPath = path.join(path.dirname(config.dataFile), backupName);
  fs.copyFileSync(config.dataFile, backupPath);
  res.json({ ok: true, file: backupPath });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error("请先登录"));
  try {
    const jwt = require("jsonwebtoken");
    const payload = jwt.verify(token, config.jwtSecret);
    const user = getData().users.find((item) => item.id === payload.userId);
    if (!user || user.banned) return next(new Error("登录无效"));
    socket.user = user;
    return next();
  } catch (error) {
    return next(new Error("登录已过期"));
  }
});

io.on("connection", (socket) => {
  socket.join(`user:${socket.user.id}`);
  for (const group of getData().groups.filter((item) => item.memberIds.includes(socket.user.id))) {
    socket.join(`group:${group.id}`);
  }
  socket.user.status = "online";
  socket.user.lastOnlineAt = now();
  save();
  socket.broadcast.emit("user:status", { userId: socket.user.id, status: "online" });

  socket.on("disconnect", () => {
    socket.user.status = "offline";
    socket.user.lastOnlineAt = now();
    save();
    socket.broadcast.emit("user:status", { userId: socket.user.id, status: "offline", lastOnlineAt: socket.user.lastOnlineAt });
  });
});

server.listen(config.port, () => {
  console.log(`Local chat API running at http://localhost:${config.port}`);
  console.log(`Admin console: http://localhost:${config.port}/admin`);
  console.log(`Default admin: ${config.adminSeed.username} / ${config.adminSeed.password}`);
});
