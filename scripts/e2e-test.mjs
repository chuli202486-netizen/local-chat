const base = process.env.BASE_URL || "http://localhost:3001";

const unique = Date.now().toString(36);
const users = {
  a: { username: `e2e_a_${unique}`, password: "123456", nickname: "端测A" },
  b: { username: `e2e_b_${unique}`, password: "123456", nickname: "端测B" },
  c: { username: `e2e_c_${unique}`, password: "123456", nickname: "端测C" }
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function api(path, options = {}) {
  const headers = {
    ...(options.body && !(options.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers || {})
  };
  const res = await fetch(`${base}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${options.method || "GET"} ${path}: ${data.message || res.status}`);
  return data;
}

async function register(user) {
  return api("/api/auth/register", { method: "POST", body: JSON.stringify(user) });
}

async function main() {
  const admin = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username: "admin", password: "admin123" })
  });
  await api("/api/admin/settings", {
    method: "PATCH",
    token: admin.token,
    body: JSON.stringify({ registrationOpen: true })
  });

  const a = await register(users.a);
  const b = await register(users.b);
  const c = await register(users.c);
  assert(a.user.id && b.user.id && c.user.id, "注册/登录失败");

  const searchB = await api(`/api/users/search?q=${users.b.username}`, { token: a.token });
  assert(searchB.users.some((user) => user.id === b.user.id), "搜索用户失败");

  await api("/api/friends/requests", {
    method: "POST",
    token: a.token,
    body: JSON.stringify({ toUserId: b.user.id, message: "端到端好友申请" })
  });
  const bRequests = await api("/api/friends/requests", { token: b.token });
  const pending = bRequests.requests.find((request) => request.fromUserId === a.user.id && request.status === "pending");
  assert(pending, "好友申请未送达");
  await api(`/api/friends/requests/${pending.id}/accept`, { method: "POST", token: b.token, body: "{}" });

  await api(`/api/friends/${b.user.id}/profile`, {
    method: "PATCH",
    token: a.token,
    body: JSON.stringify({ remark: "备注B", tags: "体验,测试" })
  });
  const aFriends = await api("/api/friends", { token: a.token });
  const friendB = aFriends.friends.find((friend) => friend.id === b.user.id);
  assert(friendB?.displayName === "备注B" && friendB.tags.includes("体验"), "好友备注/标签失败");

  const m1 = await api("/api/messages/direct", {
    method: "POST",
    token: a.token,
    body: JSON.stringify({ receiverId: b.user.id, content: "hello direct" })
  });
  const bDirect = await api(`/api/messages/direct/${a.user.id}`, { token: b.token });
  assert(bDirect.messages.some((message) => message.id === m1.message.id), "单聊记录失败");

  const reply = await api("/api/messages/direct", {
    method: "POST",
    token: b.token,
    body: JSON.stringify({ receiverId: a.user.id, content: "reply direct", replyToId: m1.message.id })
  });
  assert(reply.message.replyTo?.id === m1.message.id, "引用回复失败");
  await api("/api/messages/read", {
    method: "POST",
    token: a.token,
    body: JSON.stringify({ messageIds: [reply.message.id] })
  });

  await api("/api/conversations/settings", {
    method: "PATCH",
    token: a.token,
    body: JSON.stringify({ id: m1.message.conversationId, pinned: true, muted: true })
  });
  let aConversations = await api("/api/conversations", { token: a.token });
  const directConversation = aConversations.conversations.find((item) => item.id === m1.message.conversationId);
  assert(directConversation?.pinned && directConversation?.muted, "会话置顶/免打扰失败");

  await api(`/api/conversations/${m1.message.conversationId}`, { method: "DELETE", token: a.token });
  aConversations = await api("/api/conversations", { token: a.token });
  assert(!aConversations.conversations.some((item) => item.id === m1.message.conversationId), "删除会话失败");
  await api("/api/messages/direct", {
    method: "POST",
    token: b.token,
    body: JSON.stringify({ receiverId: a.user.id, content: "wake conversation" })
  });
  aConversations = await api("/api/conversations", { token: a.token });
  assert(aConversations.conversations.some((item) => item.id === m1.message.conversationId), "新消息未恢复会话");

  await api(`/api/messages/${m1.message.id}`, { method: "DELETE", token: a.token });
  const afterRecall = await api(`/api/messages/direct/${b.user.id}`, { token: a.token });
  const recalled = afterRecall.messages.find((message) => message.id === m1.message.id);
  assert(recalled?.messageType === "deleted", "撤回/删除消息占位失败");

  const group = await api("/api/groups", {
    method: "POST",
    token: a.token,
    body: JSON.stringify({ name: `测试群_${unique}`, announcement: "群公告", memberIds: [b.user.id, c.user.id] })
  });
  const gm = await api(`/api/groups/${group.group.id}/messages`, {
    method: "POST",
    token: b.token,
    body: JSON.stringify({ content: "hello group" })
  });
  const groupMessages = await api(`/api/groups/${group.group.id}/messages`, { token: c.token });
  assert(groupMessages.messages.some((message) => message.id === gm.message.id), "群聊消息失败");

  const moment = await api("/api/moments", {
    method: "POST",
    token: a.token,
    body: JSON.stringify({ content: "好友可见动态", imageUrls: [], visibility: "friends" })
  });
  await api("/api/moments", {
    method: "POST",
    token: a.token,
    body: JSON.stringify({ content: "仅自己动态", imageUrls: [], visibility: "private" })
  });
  const bMoments = await api("/api/moments", { token: b.token });
  assert(bMoments.moments.some((item) => item.id === moment.moment.id), "好友动态不可见");
  assert(!bMoments.moments.some((item) => item.content === "仅自己动态"), "仅自己动态泄露");
  await api(`/api/moments/${moment.moment.id}/like`, { method: "POST", token: b.token, body: "{}" });
  const firstMomentComment = await api(`/api/moments/${moment.moment.id}/comments`, {
    method: "POST",
    token: b.token,
    body: JSON.stringify({ content: "评论动态" })
  });
  const replyMomentComment = await api(`/api/moments/${moment.moment.id}/comments`, {
    method: "POST",
    token: a.token,
    body: JSON.stringify({ content: "reply moment comment", replyToId: firstMomentComment.comment.id })
  });
  const repliedMomentFeed = await api("/api/moments", { token: b.token });
  const repliedMoment = repliedMomentFeed.moments.find((item) => item.id === moment.moment.id);
  const renderedReplyComment = repliedMoment?.comments.find((comment) => comment.id === replyMomentComment.comment.id);
  assert(renderedReplyComment?.createdAt, "动态回复评论时间缺失");
  assert(renderedReplyComment?.replyTo?.id === firstMomentComment.comment.id, "动态回复关系缺失");
  assert(renderedReplyComment?.replyTo?.user?.id === b.user.id, "动态回复对象缺失");
  assert(renderedReplyComment?.replyTo?.createdAt, "被回复评论时间缺失");

  const search = await api("/api/search?q=reply", { token: a.token });
  assert(search.messages.some((message) => message.id === reply.message.id), "全局搜索消息失败");

  const adminMessages = await api("/api/admin/messages?q=hello group", { token: admin.token });
  const adminGroupMessage = adminMessages.messages.find((message) => message.id === gm.message.id);
  assert(adminGroupMessage, "管理员查看聊天记录失败");
  await api(`/api/admin/messages/${gm.message.id}`, { method: "DELETE", token: admin.token });
  const deletedGroupMessages = await api(`/api/groups/${group.group.id}/messages`, { token: c.token });
  assert(deletedGroupMessages.messages.find((message) => message.id === gm.message.id)?.messageType === "deleted", "管理员删除消息占位失败");

  const stats = await api("/api/admin/stats", { token: admin.token });
  assert(stats.users >= 3 && stats.messages >= 1 && stats.groups >= 1, "后台统计失败");

  const notifications = await api("/api/notifications", { token: b.token });
  assert(Array.isArray(notifications.notifications), "通知接口失败");

  console.log(JSON.stringify({
    ok: true,
    users: [users.a.username, users.b.username, users.c.username],
    directMessagesChecked: afterRecall.messages.length,
    groupId: group.group.id,
    stats
  }, null, 2));
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
