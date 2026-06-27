const state = {
  token: localStorage.getItem("chatAdminToken") || ""
};

const loginPanel = document.querySelector("#loginPanel");
const dashboard = document.querySelector("#dashboard");
const loginForm = document.querySelector("#loginForm");
const loginMessage = document.querySelector("#loginMessage");
const statsGrid = document.querySelector("#statsGrid");
const usersBody = document.querySelector("#usersBody");
const messagesList = document.querySelector("#messagesList");
const momentsList = document.querySelector("#momentsList");
const groupsList = document.querySelector("#groupsList");

function headers() {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${state.token}`
  };
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...headers(),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "请求失败");
  return data;
}

function showDashboard(show) {
  loginPanel.classList.toggle("hidden", show);
  dashboard.classList.toggle("hidden", !show);
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function loadStats() {
  const stats = await api("/api/admin/stats");
  const labels = {
    registeredUsers: "注册用户",
    onlineUsers: "在线人数",
    messages: "消息总数",
    todayMessages: "今日消息",
    activeUsers: "活跃用户",
    bannedUsers: "封禁用户",
    deletedMoments: "删除动态",
    groups: "群聊数量"
  };
  statsGrid.innerHTML = Object.entries(labels)
    .map(([key, label]) => `<div class="stat"><span>${label}</span><strong>${stats[key]}</strong></div>`)
    .join("");
}

async function loadUsers() {
  const { users } = await api("/api/admin/users");
  usersBody.innerHTML = users
    .map((user) => `
      <tr>
        <td>${escapeHtml(user.username)}</td>
        <td>${escapeHtml(user.nickname)}</td>
        <td>
          <span class="${user.banned ? "bad" : "ok"}">${user.banned ? "已封禁" : user.status}</span>
          ${user.mutedUntil ? `<br><small>禁言到 ${escapeHtml(user.mutedUntil)}</small>` : ""}
        </td>
        <td>${escapeHtml(user.role)}</td>
        <td>
          ${user.role === "admin" ? "" : `
            <button class="${user.banned ? "secondary" : "danger"}" data-action="ban" data-id="${user.id}" data-banned="${user.banned}">
              ${user.banned ? "解封" : "封禁"}
            </button>
            <button class="secondary" data-action="mute" data-id="${user.id}">禁言10分钟</button>
          `}
        </td>
      </tr>
    `)
    .join("");
}

async function loadMessages() {
  const { messages } = await api("/api/admin/messages?limit=80");
  messagesList.innerHTML = messages.map((message) => `
    <div class="item">
      <div class="item-head">
        <strong>${escapeHtml(message.sender?.nickname || message.sender?.username || "未知用户")}</strong>
        <span class="badge">${escapeHtml(message.conversationType)}</span>
      </div>
      <p>${message.deleted ? "[已删除]" : escapeHtml(message.content || message.imageUrl || message.type)}</p>
      <p>${escapeHtml(message.createdAt)}</p>
      ${message.deleted ? "" : `<button class="danger" data-action="delete-message" data-id="${message.id}">删除消息</button>`}
    </div>
  `).join("");
}

async function loadMoments() {
  const { moments } = await api("/api/admin/moments");
  momentsList.innerHTML = moments.map((moment) => `
    <div class="item">
      <div class="item-head">
        <strong>${escapeHtml(moment.user?.nickname || moment.user?.username || "未知用户")}</strong>
        <span class="badge">${moment.deleted ? "已删除" : "正常"}</span>
      </div>
      <p>${escapeHtml(moment.text || "[图片动态]")}</p>
      <p>点赞 ${moment.likes.length} / 评论 ${moment.comments.length}</p>
      ${moment.deleted ? "" : `<button class="danger" data-action="delete-moment" data-id="${moment.id}">删除动态</button>`}
    </div>
  `).join("");
}

async function loadGroups() {
  const { groups } = await api("/api/admin/groups");
  groupsList.innerHTML = groups.map((group) => `
    <div class="item">
      <div class="item-head">
        <strong>${escapeHtml(group.name)}</strong>
        <span class="badge">${group.memberIds.length} 人</span>
      </div>
      <p>${escapeHtml(group.notice || "暂无公告")}</p>
    </div>
  `).join("");
}

async function loadAll() {
  await Promise.all([loadStats(), loadUsers(), loadMessages(), loadMoments(), loadGroups()]);
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginMessage.textContent = "";
  const form = new FormData(loginForm);
  try {
    const { token, user } = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        username: form.get("username"),
        password: form.get("password")
      })
    });
    if (user.role !== "admin") throw new Error("请使用管理员账号登录");
    state.token = token;
    localStorage.setItem("chatAdminToken", token);
    showDashboard(true);
    await loadAll();
  } catch (error) {
    loginMessage.textContent = error.message;
  }
});

document.querySelector("#logoutButton").addEventListener("click", () => {
  state.token = "";
  localStorage.removeItem("chatAdminToken");
  showDashboard(false);
});

document.querySelector("#refreshUsers").addEventListener("click", loadUsers);
document.querySelector("#refreshMessages").addEventListener("click", loadMessages);
document.querySelector("#refreshMoments").addEventListener("click", loadMoments);
document.querySelector("#refreshGroups").addEventListener("click", loadGroups);

document.body.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  const id = button.dataset.id;

  try {
    if (action === "ban") {
      await api(`/api/admin/users/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ banned: button.dataset.banned !== "true" })
      });
      await Promise.all([loadStats(), loadUsers()]);
    }
    if (action === "mute") {
      await api(`/api/admin/users/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ mutedMinutes: 10 })
      });
      await loadUsers();
    }
    if (action === "delete-message") {
      await api(`/api/admin/messages/${id}`, { method: "DELETE" });
      await Promise.all([loadStats(), loadMessages()]);
    }
    if (action === "delete-moment") {
      await api(`/api/moments/${id}`, { method: "DELETE" });
      await Promise.all([loadStats(), loadMoments()]);
    }
  } catch (error) {
    alert(error.message);
  }
});

if (state.token) {
  showDashboard(true);
  loadAll().catch(() => {
    state.token = "";
    localStorage.removeItem("chatAdminToken");
    showDashboard(false);
  });
}
