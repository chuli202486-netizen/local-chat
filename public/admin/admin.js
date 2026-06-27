const adminState = {
  token: localStorage.getItem("chat_admin_token") || "",
  me: null,
  dateRanges: {
    dashboard: {},
    users: {},
    messages: {},
    moments: {},
    groups: {},
    settings: {}
  }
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

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(adminState.token ? { Authorization: `Bearer ${adminState.token}` } : {}),
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "操作失败");
  return data;
}

function setAuthVisible(showAuth) {
  $("#adminAuth").classList.toggle("hidden", !showAuth);
  $("#adminShell").classList.toggle("hidden", showAuth);
}

function timeText(value) {
  return value ? new Date(value).toLocaleString() : "";
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function dateQuery(view, extra = {}) {
  const params = new URLSearchParams(extra);
  const range = adminState.dateRanges[view] || {};
  if (range.from) params.set("from", range.from);
  if (range.to) params.set("to", range.to);
  const query = params.toString();
  return query ? `?${query}` : "";
}

function reloadAdminView(view) {
  if (view === "dashboard") return loadStats();
  if (view === "users") return loadUsers();
  if (view === "messages") return loadMessages($("#adminMessageSearchForm")?.q.value.trim() || "");
  if (view === "moments") return loadMoments();
  if (view === "groups") return loadGroups();
  if (view === "settings") return loadSettings();
  return Promise.resolve();
}

async function bootstrap() {
  if (!adminState.token) return setAuthVisible(true);
  try {
    const data = await api("/api/me");
    if (data.user.role !== "admin") throw new Error("不是管理员账号");
    adminState.me = data.user;
    $("#adminName").textContent = data.user.nickname;
    setAuthVisible(false);
    await Promise.all([loadStats(), loadUsers(), loadMessages(), loadMoments(), loadGroups(), loadSettings()]);
  } catch (error) {
    localStorage.removeItem("chat_admin_token");
    adminState.token = "";
    setAuthVisible(true);
  }
}

function setView(view) {
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.adminView === view));
  $$(".view").forEach((item) => item.classList.add("hidden"));
  $(`#${view}AdminView`).classList.remove("hidden");
  $("#adminTitle").textContent = { dashboard: "统计", users: "用户", messages: "记录", moments: "动态", groups: "群聊", settings: "设置" }[view];
  reloadAdminView(view);
}

async function loadStats() {
  const stats = await api(`/api/admin/stats${dateQuery("dashboard")}`);
  const labels = {
    users: "注册用户数",
    onlineUsers: "在线人数",
    messages: "消息数量",
    activeUsers: "今日活跃用户",
    violations: "违规处理",
    groups: "群聊数量",
    moments: "动态数量"
  };
  $("#statsGrid").innerHTML = Object.entries(labels).map(([key, label]) => `
    <div class="stat-card">
      <span>${label}</span>
      <strong>${stats[key]}</strong>
    </div>
  `).join("");
}

async function loadUsers() {
  const data = await api(`/api/admin/users${dateQuery("users")}`);
  $("#adminUsers").innerHTML = data.users.map((user) => `
    <tr>
      <td><strong>${user.nickname}</strong><br><span class="muted">${user.username}</span></td>
      <td>${user.role}</td>
      <td>${user.banned ? "已封禁" : user.status}${user.mutedUntil ? `<br><span class="muted">禁言到 ${timeText(user.mutedUntil)}</span>` : ""}</td>
      <td>${timeText(user.createdAt)}</td>
      <td>
        <button class="small-button" data-ban="${user.id}" data-value="${!user.banned}">${user.banned ? "解封" : "封禁"}</button>
        <button class="small-button" data-mute="${user.id}" data-minutes="60">禁言1小时</button>
        <button class="small-button" data-mute="${user.id}" data-minutes="0">解除禁言</button>
      </td>
    </tr>
  `).join("");
}

async function loadMessages(q = "") {
  const data = await api(`/api/admin/messages${dateQuery("messages", q ? { q } : {})}`);
  $("#adminMessages").innerHTML = data.messages.map((message) => `
    <tr>
      <td>${message.sender?.nickname || "用户"}</td>
      <td>${message.type === "group" ? "群聊" : "单聊"}</td>
      <td>${message.messageType === "image" ? `<a href="${message.imageUrl}" target="_blank">图片</a>` : escapeHtml(message.content)}</td>
      <td>${timeText(message.createdAt)}</td>
      <td><button class="small-button" data-delete-message="${message.id}">删除</button></td>
    </tr>
  `).join("");
}

async function loadMoments() {
  const data = await api(`/api/admin/moments${dateQuery("moments")}`);
  $("#adminMoments").innerHTML = data.moments.map((moment) => `
    <article class="data-card moment">
      <strong>${moment.user?.nickname || "用户"}</strong>
      <span class="muted">${timeText(moment.createdAt)}</span>
      <p>${escapeHtml(moment.content)}</p>
      ${moment.imageUrls?.length ? `<div class="moment-images">${moment.imageUrls.map((url) => `<img src="${url}" alt="">`).join("")}</div>` : ""}
      <button class="small-button" data-delete-moment="${moment.id}">删除违规动态</button>
    </article>
  `).join("") || `<p class="muted">暂无动态</p>`;
}

async function loadGroups() {
  const data = await api(`/api/admin/groups${dateQuery("groups")}`);
  $("#adminGroups").innerHTML = data.groups.map((group) => `
    <tr>
      <td>${group.name}</td>
      <td>${escapeHtml(group.announcement || "")}</td>
      <td>${group.members}</td>
      <td>${timeText(group.createdAt)}</td>
      <td><button class="small-button" data-delete-group="${group.id}">删除群聊</button></td>
    </tr>
  `).join("");
}

async function loadSettings() {
  const data = await api(`/api/admin/settings${dateQuery("settings")}`);
  const form = $("#adminSettingsForm");
  if (form && data.settings) {
    form.appName.value = data.settings.appName || "";
    form.registrationOpen.checked = Boolean(data.settings.registrationOpen);
  }
  const logs = data.auditLogs || [];
  $("#adminSettingsLogs").innerHTML = logs.map((log) => `
    <article class="settings-log-item">
      <div class="settings-log-head">
        <strong>${escapeHtml(log.actor?.nickname || "管理员")}</strong>
        <span class="muted">${timeText(log.createdAt)}</span>
      </div>
      <pre>${escapeHtml(JSON.stringify(log.details || {}, null, 2))}</pre>
    </article>
  `).join("") || `<p class="muted">暂无设置变更记录</p>`;
}

function bindEvents() {
  $("#adminLoginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const data = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget).entries()))
      });
      if (data.user.role !== "admin") throw new Error("不是管理员账号");
      adminState.token = data.token;
      localStorage.setItem("chat_admin_token", adminState.token);
      await bootstrap();
    } catch (error) {
      toast(error.message);
    }
  });

  $$(".nav-item").forEach((item) => item.addEventListener("click", () => setView(item.dataset.adminView)));

  $$("[data-date-filter]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const view = form.dataset.dateFilter;
      adminState.dateRanges[view] = {
        from: form.from.value,
        to: form.to.value
      };
      try {
        await reloadAdminView(view);
      } catch (error) {
        toast(error.message);
      }
    });
  });

  $$("[data-reset-date]").forEach((button) => {
    button.addEventListener("click", async () => {
      const view = button.dataset.resetDate;
      adminState.dateRanges[view] = {};
      const form = $(`[data-date-filter="${view}"]`);
      if (form) form.reset();
      try {
        await reloadAdminView(view);
      } catch (error) {
        toast(error.message);
      }
    });
  });

  $("#adminLogoutBtn").addEventListener("click", () => {
    localStorage.removeItem("chat_admin_token");
    location.reload();
  });

  $("#adminUsers").addEventListener("click", async (event) => {
    const banId = event.target.dataset.ban;
    const muteId = event.target.dataset.mute;
    if (banId) {
      await api(`/api/admin/users/${banId}`, { method: "PATCH", body: JSON.stringify({ banned: event.target.dataset.value === "true" }) });
      await loadUsers();
      await loadStats();
    }
    if (muteId) {
      await api(`/api/admin/users/${muteId}`, { method: "PATCH", body: JSON.stringify({ mutedMinutes: Number(event.target.dataset.minutes) }) });
      await loadUsers();
    }
  });

  $("#adminMessageSearchForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    await loadMessages(event.currentTarget.q.value.trim());
  });

  $("#adminMessages").addEventListener("click", async (event) => {
    const id = event.target.dataset.deleteMessage;
    if (!id) return;
    await api(`/api/admin/messages/${id}`, { method: "DELETE" });
    await loadMessages($("#adminMessageSearchForm").q.value.trim());
    await loadStats();
  });

  $("#adminMoments").addEventListener("click", async (event) => {
    const id = event.target.dataset.deleteMoment;
    if (!id) return;
    await api(`/api/moments/${id}`, { method: "DELETE" });
    await loadMoments();
    await loadStats();
  });

  $("#adminGroups").addEventListener("click", async (event) => {
    const id = event.target.dataset.deleteGroup;
    if (!id) return;
    await api(`/api/admin/groups/${id}`, { method: "DELETE" });
    await loadGroups();
    await loadStats();
  });

  $("#adminSettingsForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    await api("/api/admin/settings", {
      method: "PATCH",
      body: JSON.stringify({
        appName: form.appName.value || "本地聊天",
        registrationOpen: form.registrationOpen.checked
      })
    });
    toast("已保存");
    await loadSettings();
  });

  $("#backupBtn").addEventListener("click", async () => {
    const res = await fetch("/api/admin/backup", { method: "POST", headers: { Authorization: `Bearer ${adminState.token}` } });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "chat-backup.json";
    link.click();
    URL.revokeObjectURL(url);
  });
}

bindEvents();
bootstrap();
