const state = {
  token: localStorage.getItem("chat_token") || "",
  me: null,
  friends: [],
  groups: [],
  conversations: [],
  currentChat: null,
  socket: null,
  pendingMessages: new Map(),
  renderedMessages: new Map(),
  replyTo: null,
  momentReplyTo: null
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add("hidden"), 2400);
}

function initials(user) {
  return (user?.nickname || user?.username || "?").slice(0, 1).toUpperCase();
}

function avatar(user) {
  if (user?.avatarUrl) return `<span class="avatar"><img src="${user.avatarUrl}" alt=""></span>`;
  return `<span class="avatar">${initials(user)}</span>`;
}

function timeText(value) {
  if (!value) return "";
  return new Date(value).toLocaleString();
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "操作失败");
  return data;
}

function setAuthVisible(showAuth) {
  $("#authShell").classList.toggle("hidden", !showAuth);
  $("#appShell").classList.toggle("hidden", showAuth);
}

function setView(view) {
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === view));
  $$(".view").forEach((item) => item.classList.add("hidden"));
  $(`#${view}View`)?.classList.remove("hidden");
  $("#viewTitle").textContent = { chat: "聊天", contacts: "联系人", groups: "群聊", moments: "动态", notice: "通知", search: "搜索", settings: "设置" }[view] || "聊天";
  if (view === "contacts") loadFriendRequests();
  if (view === "groups") renderGroups();
  if (view === "moments") {
    setMomentComposer(false);
    loadMoments();
  }
  if (view === "notice") loadNotifications();
}

function updateMeUi(unread = 0) {
  $("#myAvatar").innerHTML = state.me?.avatarUrl ? `<img src="${state.me.avatarUrl}" alt="">` : initials(state.me);
  $("#profileAvatarPreview").innerHTML = state.me?.avatarUrl ? `<img src="${state.me.avatarUrl}" alt="">` : initials(state.me);
  $("#myName").textContent = state.me?.nickname || "";
  $("#myStatus").textContent = state.me?.signature || state.me?.username || "";
  $("#unreadBadge").textContent = unread;
  $("#unreadBadge").classList.toggle("hidden", unread < 1);

  const form = $("#profileForm");
  form.nickname.value = state.me.nickname || "";
  form.avatarUrl.value = state.me.avatarUrl || "";
  form.avatarFile.value = "";
  form.signature.value = state.me.signature || "";
  form.bio.value = state.me.bio || "";
  form.allowSearch.checked = state.me.privacy?.allowSearch !== false;
  form.showOnline.checked = state.me.privacy?.showOnline !== false;
  form.doNotDisturb.checked = Boolean(state.me.settings?.doNotDisturb);
}

async function bootstrap() {
  if (!state.token) {
    setAuthVisible(true);
    return;
  }
  try {
    const data = await api("/api/me");
    state.me = data.user;
    setAuthVisible(false);
    updateMeUi(data.unreadCount);
    connectSocket();
    await Promise.all([loadFriends(), loadGroups(), loadNotifications(), loadConversations()]);
    renderConversations();
    renderGroups();
  } catch {
    localStorage.removeItem("chat_token");
    state.token = "";
    setAuthVisible(true);
  }
}

function connectSocket() {
  if (state.socket) state.socket.disconnect();
  state.socket = io({ auth: { token: state.token } });
  state.socket.on("message:new", (message) => {
    if (state.currentChat && matchCurrentChat(message)) {
      addMessage(message);
      markVisibleMessagesRead();
    } else {
      toast("收到新消息");
      api("/api/me").then((data) => updateMeUi(data.unreadCount)).catch(() => {});
    }
    loadConversations().then(renderConversations).catch(() => {});
  });
  state.socket.on("message:updated", (message) => {
    const node = messageNode(message.id);
    if (node) addMessage(message, { replaceId: message.id });
    loadConversations().then(renderConversations).catch(() => {});
  });
  state.socket.on("notification:new", (notice) => {
    toast(notice.title);
    loadNotifications();
  });
}

function matchCurrentChat(message) {
  if (state.currentChat?.type === "direct") return message.type === "direct" && message.conversationId === state.currentChat.id;
  if (state.currentChat?.type === "group") return message.type === "group" && message.groupId === state.currentChat.id;
  return false;
}

async function authSubmit(path, form) {
  const body = Object.fromEntries(new FormData(form).entries());
  const data = await api(path, { method: "POST", body: JSON.stringify(body) });
  state.token = data.token;
  state.me = data.user;
  localStorage.setItem("chat_token", state.token);
  await bootstrap();
}

async function loadFriends() {
  const data = await api("/api/friends");
  state.friends = data.friends;
  const select = $("#groupForm select[name='memberIds']");
  select.innerHTML = state.friends.map((friend) => `<option value="${friend.id}">${friend.displayName || friend.nickname} (${friend.username})</option>`).join("");
}

async function loadGroups() {
  const data = await api("/api/groups");
  state.groups = data.groups;
}

async function loadConversations() {
  const data = await api("/api/conversations");
  state.conversations = data.conversations;
}

function conversationPreview(item) {
  if (item.lastMessageText) {
    const sender = item.lastMessage?.senderId === state.me.id ? "我：" : item.type === "group" && item.lastMessage?.sender ? `${item.lastMessage.sender.nickname}：` : "";
    return `${sender}${item.lastMessageText}`;
  }
  return item.subtitle || "";
}

function renderReplyBar() {
  $("#replyBar").classList.toggle("hidden", !state.replyTo);
  $("#replyText").textContent = state.replyTo
    ? `回复 ${state.replyTo.senderName}：${state.replyTo.text}`
    : "";
}

function renderConversations() {
  $("#conversationList").innerHTML =
    state.conversations.map((item) => `
      <button class="list-item ${state.currentChat?.id === item.id ? "active" : ""}" data-chat-type="${item.type}" data-chat-id="${item.id}">
        ${item.avatarUser ? avatar(item.avatarUser) : `<span class="avatar">群</span>`}
        <span class="list-item-main">
          <strong>${item.pinned ? "↑ " : ""}${escapeHtml(item.name)} ${item.muted ? "· 免打扰" : ""}</strong>
          <span>${escapeHtml(conversationPreview(item))}</span>
        </span>
        ${item.unreadCount ? `<span class="badge">${item.unreadCount}</span>` : ""}
      </button>
    `).join("") || `<div class="data-card">还没有会话</div>`;
}

async function openChat(type, id) {
  const conversation = state.conversations.find((item) => item.type === type && item.id === id);
  if (!conversation) return toast("会话不存在");
  state.currentChat = conversation;
  renderConversations();
  $("#chatTitle").textContent = conversation.name;
  $("#chatSubtitle").textContent = conversation.subtitle || "";
  $("#pinChatBtn").textContent = conversation.pinned ? "取消置顶" : "置顶";
  $("#muteChatBtn").textContent = conversation.muted ? "取消免打扰" : "免打扰";
  $("#profileBtn").classList.toggle("hidden", conversation.type !== "direct");
  $("#messageList").innerHTML = "";
  state.renderedMessages.clear();
  state.replyTo = null;
  renderReplyBar();
  const data = type === "direct"
    ? await api(`/api/messages/direct/${conversation.targetId}`)
    : await api(`/api/groups/${conversation.id}/messages`);
  data.messages.forEach(addMessage);
  markVisibleMessagesRead();
  await loadConversations();
  renderConversations();
}

function messageStatusText(message) {
  if (message.status === "sending") return "发送中";
  if (message.status === "failed") return "发送失败，点此重发";
  if (message.senderId === state.me.id) return message.readBy?.length > 1 ? "已读" : "已发送";
  return "";
}

function messagePlainText(message) {
  if (message.deleted || message.messageType === "deleted") return "该消息已被删除";
  if (message.messageType === "image") return "[图片]";
  return message.content || "";
}

function getRenderedMessage(id) {
  const message = state.renderedMessages.get(id);
  if (!message) return null;
  return {
    id: message.id,
    senderName: message.senderId === state.me.id ? "我" : message.sender?.nickname || "用户",
    text: messagePlainText(message)
  };
}

function messageNode(id) {
  if (!id) return null;
  return $(`#messageList [data-message-id="${CSS.escape(String(id))}"]`);
}

function addMessage(message, options = {}) {
  const existing = messageNode(message.id);
  const replacing = messageNode(options.replaceId);
  if (existing && existing !== replacing) {
    if (replacing) replacing.remove();
    return;
  }
  if (replacing) replacing.remove();
  else if (existing) return;
  state.renderedMessages.set(message.id, message);
  const mine = message.senderId === state.me.id;
  const senderUser = mine ? state.me : message.sender;
  const wrap = document.createElement("div");
  wrap.className = `message ${mine ? "mine" : ""} ${message.status === "failed" ? "failed" : ""}`;
  wrap.dataset.messageId = message.id;
  if (message.status === "failed") wrap.dataset.retryMessageId = message.id;
  const body = message.messageType === "image"
    ? `<img src="${message.imageUrl}" alt="聊天图片" data-preview-image="${message.imageUrl}">`
    : message.messageType === "deleted"
      ? `<div class="bubble deleted-message">该消息已被删除</div>`
    : `<div class="bubble">${escapeHtml(message.content || "")}</div>`;
  wrap.innerHTML = `
    <div class="message-avatar">${avatar(senderUser)}</div>
    <div class="message-content">
      <div class="muted">${mine ? "我" : message.sender?.nickname || "用户"} · ${timeText(message.createdAt)}</div>
      ${message.replyTo ? `<div class="reply-quote">${escapeHtml(message.replyTo.sender?.nickname || "用户")}：${escapeHtml(message.replyTo.text || "")}</div>` : ""}
      ${body}
      <button class="message-status" type="button" ${message.status === "failed" ? `data-retry="${message.id}"` : ""}>${messageStatusText(message)}</button>
      ${message.status === "failed" || message.messageType === "deleted" ? "" : `
        <div class="message-actions">
          <button class="small-button" type="button" data-copy-message="${message.id}">复制</button>
          <button class="small-button" type="button" data-reply-message="${message.id}">引用</button>
          ${mine ? `<button class="small-button" type="button" data-delete-message="${message.id}">撤回</button>` : ""}
        </div>
      `}
      </div>
  `;
  $("#messageList").appendChild(wrap);
  $("#messageList").scrollTop = $("#messageList").scrollHeight;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function markVisibleMessagesRead() {
  const ids = $$("#messageList .message").map((item) => item.dataset.messageId).filter(Boolean);
  if (ids.length) await api("/api/messages/read", { method: "POST", body: JSON.stringify({ messageIds: ids }) }).catch(() => {});
  api("/api/me").then((data) => updateMeUi(data.unreadCount)).catch(() => {});
}

async function sendMessage(content, imageUrl = "") {
  if (!state.currentChat) return toast("请选择会话");
  if (!content && !imageUrl) return;
  const tempId = `temp-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const body = {
    content,
    imageUrl,
    messageType: imageUrl ? "image" : "text"
  };
  if (state.replyTo?.id) body.replyToId = state.replyTo.id;
  const pending = {
    id: tempId,
    type: state.currentChat.type,
    conversationId: state.currentChat.id,
    groupId: state.currentChat.type === "group" ? state.currentChat.id : undefined,
    senderId: state.me.id,
    sender: state.me,
    messageType: body.messageType,
    content,
    imageUrl,
    readBy: [state.me.id],
    status: "sending",
    createdAt: new Date().toISOString()
  };
  state.pendingMessages.set(tempId, { body, chat: { ...state.currentChat } });
  addMessage(pending);
  try {
    let data;
    if (state.currentChat.type === "direct") {
      body.receiverId = state.currentChat.targetId;
      data = await api("/api/messages/direct", { method: "POST", body: JSON.stringify(body) });
    } else {
      data = await api(`/api/groups/${state.currentChat.id}/messages`, { method: "POST", body: JSON.stringify(body) });
    }
    addMessage({ ...data.message, status: "sent" }, { replaceId: tempId });
    state.pendingMessages.delete(tempId);
    await loadConversations();
    renderConversations();
    state.replyTo = null;
    renderReplyBar();
  } catch (error) {
    addMessage({ ...pending, status: "failed" }, { replaceId: tempId });
    toast(error.message);
  }
}

async function uploadFile(file) {
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch("/api/uploads", {
    method: "POST",
    headers: { Authorization: `Bearer ${state.token}` },
    body: formData
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || "上传失败");
  return data.url;
}

async function loadFriendRequests() {
  await loadFriends();
  renderFriendList();
  const data = await api("/api/friends/requests");
  const pending = data.requests.filter((item) => item.status === "pending");
  $("#friendRequests").innerHTML = pending.map((item) => {
    const incoming = item.toUserId === state.me.id;
    const user = incoming ? item.fromUser : item.toUser;
    return `
      <div class="data-card">
        <strong>${user.nickname}</strong>
        <p class="muted">${item.message || "好友申请"}</p>
        ${incoming ? `
          <button class="small-button" data-request-action="accept" data-id="${item.id}">通过</button>
          <button class="small-button" data-request-action="reject" data-id="${item.id}">拒绝</button>
        ` : `<span class="muted">等待对方处理</span>`}
      </div>
    `;
  }).join("") || `<p class="muted">暂无申请</p>`;
  renderConversations();
}

function renderFriendList() {
  const sorted = [...state.friends].sort((a, b) => (a.displayName || a.nickname).localeCompare(b.displayName || b.nickname, "zh-CN"));
  const groups = sorted.reduce((acc, friend) => {
    const key = (friend.displayName || friend.nickname || friend.username || "#").slice(0, 1).toUpperCase();
    acc[key] ||= [];
    acc[key].push(friend);
    return acc;
  }, {});
  $("#friendList").innerHTML = Object.entries(groups).map(([key, friends]) => `
    <div class="friend-group">
      <div class="friend-group-title">${escapeHtml(key)}</div>
      ${friends.map((friend) => `
        <div class="data-card">
          <strong>${escapeHtml(friend.displayName || friend.nickname)}</strong>
          <p class="muted">${friend.remark ? `昵称：${escapeHtml(friend.nickname)} · ` : ""}${friend.username} ${friend.status === "online" ? "在线" : friend.lastOnlineAt ? `最后在线 ${timeText(friend.lastOnlineAt)}` : ""}</p>
          ${friend.tags?.length ? `<p class="muted">${friend.tags.map((tag) => `#${escapeHtml(tag)}`).join(" ")}</p>` : ""}
          <button class="small-button" data-profile-friend="${friend.id}">资料</button>
          <button class="small-button" data-chat-friend="${friend.id}">聊天</button>
          <button class="small-button" data-delete-friend="${friend.id}">删除好友</button>
          <button class="small-button" data-block-friend="${friend.id}">拉黑</button>
        </div>
      `).join("")}
    </div>
  `).join("") || `<p class="muted">暂无好友</p>`;
}

function openProfile(friendId) {
  const friend = state.friends.find((item) => item.id === friendId) || state.currentChat?.avatarUser;
  if (!friend) return toast("好友不存在");
  $("#profileModalBody").innerHTML = `
    <div class="profile-card">
      ${avatar(friend)}
      <div>
        <h3>${escapeHtml(friend.displayName || friend.nickname)}</h3>
        <p class="muted">账号：${escapeHtml(friend.username)}</p>
        <p>${escapeHtml(friend.signature || "这个人还没有个性签名")}</p>
      </div>
    </div>
    <form id="friendProfileForm" class="field-stack" data-friend-id="${friend.id}">
      <input name="remark" placeholder="备注名" value="${escapeHtml(friend.remark || "")}" />
      <input name="tags" placeholder="标签，多个用逗号隔开" value="${escapeHtml((friend.tags || []).join(","))}" />
      <button class="primary-button" type="submit">保存资料</button>
    </form>
  `;
  $("#profileModal").classList.remove("hidden");
}

function openImagePreview(url) {
  $("#previewImage").src = url;
  $("#imagePreview").classList.remove("hidden");
}

function renderGroups() {
  $("#groupList").innerHTML = state.groups.map((group) => `
    <div class="data-card">
      <strong>${group.name}</strong>
      <p class="muted">${group.announcement || "暂无公告"}</p>
      <button class="small-button" data-open-group="${group.id}">进入聊天</button>
      <button class="small-button" data-leave-group="${group.id}">退出群</button>
    </div>
  `).join("") || `<p class="muted">暂无群聊</p>`;
}

function setMomentComposer(open) {
  const panel = $("#momentComposer");
  const toggle = $("#openMomentComposerBtn");
  const form = $("#momentForm");
  panel.classList.toggle("hidden", !open);
  toggle.setAttribute("aria-expanded", String(open));
  if (open) form.content.focus();
  else form.reset();
}

function setMomentCommentReply(momentId, commentId, replyName = "") {
  state.momentReplyTo = commentId ? { momentId, commentId, replyName } : null;
  const form = $(`[data-comment-form="${CSS.escape(momentId)}"]`);
  if (!form) return;
  form.replyToId.value = commentId || "";
  form.content.placeholder = commentId ? `回复 ${replyName || "用户"}` : "评论";
  const hint = form.querySelector(".moment-reply-hint");
  hint?.classList.toggle("hidden", !commentId);
  form.querySelector(".moment-reply-name").textContent = replyName || "用户";
  if (commentId) form.content.focus();
}

function renderMomentComment(moment, comment) {
  const commenterName = comment.user?.nickname || "用户";
  const replyName = comment.replyTo?.user?.nickname || "";
  const replyLabel = comment.replyTo ? ` <span class="moment-reply-arrow">回复</span> <strong>${escapeHtml(replyName || "用户")}</strong>` : "";
  const replyQuote = comment.replyTo ? `
    <div class="moment-reply-quote">
      <div class="moment-reply-quote-head">
        <span>${escapeHtml(replyName || "用户")}</span>
        <time>${timeText(comment.replyTo.createdAt)}</time>
      </div>
      <div>${escapeHtml(comment.replyTo.content || "")}</div>
    </div>
  ` : "";
  return `
    <div class="moment-comment">
      ${avatar(comment.user)}
      <div class="moment-comment-body">
        <div class="moment-comment-head">
          <span class="moment-comment-relation">
            <strong>${escapeHtml(commenterName)}</strong>${replyLabel}
          </span>
          <time class="moment-comment-time">${timeText(comment.createdAt)}</time>
          <button class="moment-reply-button" type="button" data-reply-moment="${moment.id}" data-reply-comment="${comment.id}" data-reply-name="${escapeHtml(commenterName)}">回复</button>
        </div>
        <p>${escapeHtml(comment.content)}</p>
        ${replyQuote}
      </div>
    </div>
  `;
}

async function loadMoments() {
  const data = await api("/api/moments");
  $("#momentList").innerHTML = data.moments.map((moment) => {
    const likes = moment.likes || [];
    const comments = moment.comments || [];
    const likedByMe = likes.some((like) => like.userId === state.me.id);
    const likeNames = likes.map((like) => like.user?.nickname || "用户").join("、");
    const replying = state.momentReplyTo?.momentId === moment.id ? state.momentReplyTo : null;
    return `
    <article class="data-card moment" data-moment-card="${moment.id}">
      <div class="moment-author">
        ${avatar(moment.user)}
        <div class="moment-author-main">
          <strong>${escapeHtml(moment.user?.nickname || "用户")}</strong>
          <span>${timeText(moment.createdAt)} · ${moment.visibility === "private" ? "仅自己可见" : "好友可见"}</span>
        </div>
        ${moment.userId === state.me.id ? `<button class="small-button" type="button" data-delete-moment="${moment.id}">删除</button>` : ""}
      </div>
      <div class="moment-content-text">${escapeHtml(moment.content || "")}</div>
      ${moment.imageUrls?.length ? `<div class="moment-images">${moment.imageUrls.map((url) => `<img src="${url}" alt="" data-preview-image="${url}">`).join("")}</div>` : ""}
      <div class="moment-actions">
        <button class="small-button ${likedByMe ? "active" : ""}" type="button" data-like="${moment.id}">${likedByMe ? "已赞" : "赞"} ${likes.length}</button>
      </div>
      ${likes.length ? `
        <div class="moment-likes" title="${escapeHtml(likeNames)}">
          <span class="moment-like-label">赞</span>
          <div class="moment-like-avatars">
            ${likes.map((like) => `<span class="moment-like-person" title="${escapeHtml(like.user?.nickname || "用户")}">${avatar(like.user)}</span>`).join("")}
          </div>
          <span class="moment-like-names">${escapeHtml(likeNames)}</span>
        </div>
      ` : ""}
      ${comments.length ? `
        <div class="moment-comments">
          ${comments.map((comment) => renderMomentComment(moment, comment)).join("")}
        </div>
      ` : ""}
      <form class="field-stack moment-comment-form" data-comment-form="${moment.id}">
        <div class="moment-reply-hint ${replying ? "" : "hidden"}">
          <span>回复 <strong class="moment-reply-name">${escapeHtml(replying?.replyName || "")}</strong></span>
          <button class="moment-cancel-reply" type="button" data-cancel-reply="${moment.id}">取消</button>
        </div>
        <input name="replyToId" type="hidden" value="${escapeHtml(replying?.commentId || "")}" />
        <input name="content" placeholder="${replying ? `回复 ${escapeHtml(replying.replyName || "用户")}` : "评论"}" />
      </form>
    </article>
  `;
  }).join("") || `<p class="muted">暂无动态</p>`;
}

async function loadNotifications() {
  const data = await api("/api/notifications");
  const unread = data.notifications.filter((item) => !item.read).length;
  $("#notificationList").innerHTML = data.notifications.map((notice) => `
    <div class="data-card">
      <strong>${notice.read ? "" : "● "}${notice.title}</strong>
      <p>${notice.content}</p>
      <p class="muted">${timeText(notice.createdAt)}</p>
    </div>
  `).join("") || `<p class="muted">暂无通知</p>`;
  return unread;
}

function renderSearchResults(data) {
  $("#globalSearchResults").innerHTML = `
    <div class="data-card"><strong>好友</strong>${data.friends.map((item) => `<p>${item.nickname} <span class="muted">${item.username}</span></p>`).join("") || `<p class="muted">无</p>`}</div>
    <div class="data-card"><strong>群聊</strong>${data.groups.map((item) => `<p>${item.name}</p>`).join("") || `<p class="muted">无</p>`}</div>
    <div class="data-card"><strong>聊天记录</strong>${data.messages.map((item) => `<p>${item.sender?.nickname || "用户"}：${escapeHtml(item.content || "[图片]")}</p>`).join("") || `<p class="muted">无</p>`}</div>
    <div class="data-card"><strong>动态</strong>${data.moments.map((item) => `<p>${escapeHtml(item.content || "")}</p>`).join("") || `<p class="muted">无</p>`}</div>
  `;
}

function bindEvents() {
  $$(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      $$(".tab").forEach((item) => item.classList.remove("active"));
      tab.classList.add("active");
      $("#loginForm").classList.toggle("hidden", tab.dataset.authTab !== "login");
      $("#registerForm").classList.toggle("hidden", tab.dataset.authTab !== "register");
    });
  });

  $("#loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await authSubmit("/api/auth/login", event.currentTarget); } catch (error) { toast(error.message); }
  });

  $("#registerForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await authSubmit("/api/auth/register", event.currentTarget); } catch (error) { toast(error.message); }
  });

  $$(".nav-item").forEach((item) => item.addEventListener("click", () => setView(item.dataset.view)));

  $("#logoutBtn").addEventListener("click", async () => {
    await api("/api/auth/logout", { method: "POST", body: "{}" }).catch(() => {});
    localStorage.removeItem("chat_token");
    location.reload();
  });

  $("#conversationList").addEventListener("click", (event) => {
    const item = event.target.closest("[data-chat-id]");
    if (!item) return;
    openChat(item.dataset.chatType, item.dataset.chatId).catch((error) => toast(error.message));
  });

  $("#messageForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $("#messageInput");
    const content = input.value.trim();
    input.value = "";
    try { await sendMessage(content); } catch (error) { toast(error.message); }
  });

  $("#messageInput").addEventListener("keydown", async (event) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    $("#messageForm").requestSubmit();
  });

  $("#messageList").addEventListener("click", async (event) => {
    const imageUrl = event.target.dataset.previewImage;
    const retryId = event.target.dataset.retry;
    const copyId = event.target.dataset.copyMessage;
    const replyId = event.target.dataset.replyMessage;
    const deleteId = event.target.dataset.deleteMessage;
    if (imageUrl) openImagePreview(imageUrl);
    if (retryId) {
      const pending = state.pendingMessages.get(retryId);
      if (!pending) return toast("这条消息已经无法重发");
      const failedNode = $(`#messageList [data-message-id="${CSS.escape(retryId)}"]`);
      if (failedNode) failedNode.remove();
      state.currentChat = pending.chat;
      await sendMessage(pending.body.content || "", pending.body.imageUrl || "");
    }
    if (copyId) {
      const message = getRenderedMessage(copyId);
      await navigator.clipboard?.writeText(message?.text || "");
      toast("已复制");
    }
    if (replyId) {
      const message = getRenderedMessage(replyId);
      if (!message) return;
      state.replyTo = message;
      renderReplyBar();
      $("#messageInput").focus();
    }
    if (deleteId) {
      const data = await api(`/api/messages/${deleteId}`, { method: "DELETE" });
      addMessage(data.message, { replaceId: deleteId });
      await loadConversations();
      renderConversations();
    }
  });

  $("#cancelReplyBtn").addEventListener("click", () => {
    state.replyTo = null;
    renderReplyBar();
  });

  $("#imageInput").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const url = await uploadFile(file);
      await sendMessage("", url);
      event.target.value = "";
    } catch (error) {
      toast(error.message);
    }
  });

  $("#emojiBtn").addEventListener("click", () => $("#emojiRow").classList.toggle("hidden"));
  $("#emojiRow").innerHTML = ["😀", "😂", "😍", "👍", "🎉", "🙏", "🔥", "💬"].map((emoji) => `<button class="small-button" type="button">${emoji}</button>`).join("");
  $("#emojiRow").addEventListener("click", (event) => {
    if (event.target.tagName === "BUTTON") $("#messageInput").value += event.target.textContent;
  });

  $("#userSearchForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const q = event.currentTarget.q.value.trim();
    const data = await api(`/api/users/search?q=${encodeURIComponent(q)}`);
    $("#userSearchResults").innerHTML = data.users.map((user) => `
      <div class="data-card">
        <strong>${user.nickname}</strong>
        <p class="muted">${user.username}</p>
        <button class="small-button" data-add-friend="${user.id}">添加好友</button>
      </div>
    `).join("") || `<p class="muted">没有找到用户</p>`;
  });

  $("#userSearchResults").addEventListener("click", async (event) => {
    const id = event.target.dataset.addFriend;
    if (!id) return;
    try {
      await api("/api/friends/requests", { method: "POST", body: JSON.stringify({ toUserId: id, message: "你好，加个好友吧" }) });
      toast("好友申请已发送");
    } catch (error) {
      toast(error.message);
    }
  });

  $("#friendRequests").addEventListener("click", async (event) => {
    const action = event.target.dataset.requestAction;
    const id = event.target.dataset.id;
    if (!action || !id) return;
    await api(`/api/friends/requests/${id}/${action}`, { method: "POST", body: "{}" });
    await loadFriendRequests();
    await loadFriends();
    await loadConversations();
    renderConversations();
  });

  $("#friendList").addEventListener("click", async (event) => {
    const profileId = event.target.dataset.profileFriend;
    const chatId = event.target.dataset.chatFriend;
    const deleteId = event.target.dataset.deleteFriend;
    const blockId = event.target.dataset.blockFriend;
    if (profileId) openProfile(profileId);
    if (chatId) {
      const conversation = state.conversations.find((item) => item.targetId === chatId);
      setView("chat");
      if (conversation) await openChat("direct", conversation.id);
    }
    if (deleteId) {
      await api(`/api/friends/${deleteId}`, { method: "DELETE" });
      await loadFriends();
      await loadConversations();
      renderFriendList();
      renderConversations();
    }
    if (blockId) {
      await api(`/api/blocks/${blockId}`, { method: "POST", body: "{}" });
      await api(`/api/friends/${blockId}`, { method: "DELETE" });
      await loadFriends();
      await loadConversations();
      renderFriendList();
      renderConversations();
      toast("已拉黑");
    }
  });

  $("#groupForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const memberIds = [...form.memberIds.selectedOptions].map((item) => item.value);
    await api("/api/groups", {
      method: "POST",
      body: JSON.stringify({ name: form.name.value, announcement: form.announcement.value, memberIds })
    });
    form.reset();
    await loadGroups();
    await loadConversations();
    renderGroups();
    renderConversations();
  });

  $("#groupList").addEventListener("click", async (event) => {
    const openId = event.target.dataset.openGroup;
    const leaveId = event.target.dataset.leaveGroup;
    if (openId) {
      setView("chat");
      await openChat("group", openId);
    }
    if (leaveId) {
      await api(`/api/groups/${leaveId}/members/me`, { method: "DELETE" });
      await loadGroups();
      await loadConversations();
      renderGroups();
      renderConversations();
    }
  });

  $("#openMomentComposerBtn").addEventListener("click", () => setMomentComposer(true));
  $("#cancelMomentComposerBtn").addEventListener("click", () => setMomentComposer(false));

  $("#momentForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const imageUrls = form.imageUrls.value.split(",").map((item) => item.trim()).filter(Boolean);
    const uploadedUrls = [];
    for (const file of form.images.files) {
      uploadedUrls.push(await uploadFile(file));
    }
    await api("/api/moments", {
      method: "POST",
      body: JSON.stringify({
        content: form.content.value,
        imageUrls: [...imageUrls, ...uploadedUrls],
        visibility: form.visibility.value
      })
    });
    form.reset();
    setMomentComposer(false);
    await loadMoments();
  });

  $("#momentList").addEventListener("click", async (event) => {
    const imageUrl = event.target.dataset.previewImage;
    const likeId = event.target.dataset.like;
    const deleteId = event.target.dataset.deleteMoment;
    const replyCommentId = event.target.dataset.replyComment;
    const replyMomentId = event.target.dataset.replyMoment;
    const cancelReplyMomentId = event.target.dataset.cancelReply;
    if (imageUrl) openImagePreview(imageUrl);
    if (replyCommentId && replyMomentId) {
      setMomentCommentReply(replyMomentId, replyCommentId, event.target.dataset.replyName || "用户");
    }
    if (cancelReplyMomentId) {
      setMomentCommentReply(cancelReplyMomentId, null);
    }
    if (likeId) {
      await api(`/api/moments/${likeId}/like`, { method: "POST", body: "{}" });
      await loadMoments();
    }
    if (deleteId) {
      if (!confirm("确定删除这条动态吗？删除后将不再显示在动态列表中。")) return;
      await api(`/api/moments/${deleteId}`, { method: "DELETE" });
      await loadMoments();
      toast("动态已删除");
    }
  });

  $("#momentList").addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-comment-form]");
    if (!form) return;
    event.preventDefault();
    const id = form.dataset.commentForm;
    await api(`/api/moments/${id}/comments`, {
      method: "POST",
      body: JSON.stringify({ content: form.content.value, replyToId: form.replyToId.value || null })
    });
    state.momentReplyTo = null;
    await loadMoments();
  });

  $("#readAllBtn").addEventListener("click", async () => {
    await api("/api/notifications/read", { method: "POST", body: "{}" });
    await loadNotifications();
  });

  $("#globalSearchForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const q = event.currentTarget.q.value.trim();
    const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
    renderSearchResults(data);
  });

  $("#profileForm").avatarFile.addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const previewUrl = URL.createObjectURL(file);
    $("#profileAvatarPreview").innerHTML = `<img src="${previewUrl}" alt="">`;
    try {
      const url = await uploadFile(file);
      $("#profileForm").avatarUrl.value = url;
      $("#profileAvatarPreview").innerHTML = `<img src="${url}" alt="">`;
      toast("头像已上传，点击保存后生效");
    } catch (error) {
      toast(error.message);
      updateMeUi();
    } finally {
      URL.revokeObjectURL(previewUrl);
    }
  });

  $("#profileForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = await api("/api/me", {
      method: "PATCH",
      body: JSON.stringify({
        nickname: form.nickname.value,
        avatarUrl: form.avatarUrl.value,
        signature: form.signature.value,
        bio: form.bio.value,
        privacy: { allowSearch: form.allowSearch.checked, showOnline: form.showOnline.checked },
        settings: { doNotDisturb: form.doNotDisturb.checked }
      })
    });
    state.me = data.user;
    updateMeUi();
    toast("已保存");
  });

  $("#passwordForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      await api("/api/me/password", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form).entries())) });
      form.reset();
      toast("密码已修改");
    } catch (error) {
      toast(error.message);
    }
  });

  $("#clearCacheBtn").addEventListener("click", () => {
    localStorage.clear();
    toast("已清理");
  });

  $("#profileBtn").addEventListener("click", () => {
    if (state.currentChat?.type === "direct") openProfile(state.currentChat.targetId);
  });

  $("#pinChatBtn").addEventListener("click", async () => {
    if (!state.currentChat) return;
    const pinned = !state.currentChat.pinned;
    await api("/api/conversations/settings", { method: "PATCH", body: JSON.stringify({ id: state.currentChat.id, pinned }) });
    await loadConversations();
    state.currentChat = state.conversations.find((item) => item.id === state.currentChat.id);
    renderConversations();
    $("#pinChatBtn").textContent = pinned ? "取消置顶" : "置顶";
  });

  $("#muteChatBtn").addEventListener("click", async () => {
    if (!state.currentChat) return;
    const muted = !state.currentChat.muted;
    await api("/api/conversations/settings", { method: "PATCH", body: JSON.stringify({ id: state.currentChat.id, muted }) });
    await loadConversations();
    state.currentChat = state.conversations.find((item) => item.id === state.currentChat.id);
    renderConversations();
    $("#muteChatBtn").textContent = muted ? "取消免打扰" : "免打扰";
  });

  $("#hideChatBtn").addEventListener("click", async () => {
    if (!state.currentChat) return;
    await api(`/api/conversations/${state.currentChat.id}`, { method: "DELETE" });
    state.currentChat = null;
    $("#chatTitle").textContent = "请选择一个好友或群聊";
    $("#chatSubtitle").textContent = "";
    $("#messageList").innerHTML = "";
    await loadConversations();
    renderConversations();
    toast("会话已删除，新消息来时会重新出现");
  });

  document.addEventListener("click", async (event) => {
    if (event.target.matches("[data-close-modal]") || event.target.classList.contains("modal")) {
      event.target.closest(".modal")?.classList.add("hidden");
    }
  });

  $("#profileModal").addEventListener("submit", async (event) => {
    const form = event.target.closest("#friendProfileForm");
    if (!form) return;
    event.preventDefault();
    await api(`/api/friends/${form.dataset.friendId}/profile`, {
      method: "PATCH",
      body: JSON.stringify({ remark: form.remark.value, tags: form.tags.value })
    });
    await loadFriends();
    await loadConversations();
    renderFriendList();
    renderConversations();
    $("#profileModal").classList.add("hidden");
    toast("资料已保存");
  });
}

bindEvents();
bootstrap();
