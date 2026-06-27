package com.localchat.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final int PICK_IMAGE_REQUEST = 3001;
    private static final int BG = Color.rgb(237, 237, 237);
    private static final int PANEL = Color.WHITE;
    private static final int INK = Color.rgb(36, 39, 37);
    private static final int MUTED = Color.rgb(116, 112, 104);
    private static final int PRIMARY = Color.rgb(7, 193, 96);
    private static final int LINE = Color.rgb(221, 221, 221);

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    private SessionStore session;
    private ApiClient api;
    private NotificationHelper notificationHelper;
    private RealtimeClient realtimeClient;
    private JSONObject me;
    private LinearLayout root;
    private LinearLayout content;
    private LinearLayout nav;
    private TextView title;
    private TextView headerBadge;
    private ProgressBar progress;
    private String activeTab = "chats";
    private Runnable currentChatReload;
    private String pendingUploadMode;
    private JSONObject pendingUploadConversation;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        session = new SessionStore(this);
        api = new ApiClient(BuildConfig.CHAT_BASE_URL, session.token());
        notificationHelper = new NotificationHelper(this);
        realtimeClient = new RealtimeClient(BuildConfig.CHAT_BASE_URL, new RealtimeClient.Listener() {
            @Override
            public void onMessage(JSONObject message) {
                main.post(() -> handleRealtimeMessage(message));
            }

            @Override
            public void onNotification(JSONObject notification) {
                main.post(() -> handleRealtimeNotification(notification));
            }

            @Override
            public void onConnectionChanged(boolean connected) {
            }
        });
        requestNotificationPermission();
        if (session.token().isEmpty()) {
            showAuth(false);
        } else {
            loadMeThenMain();
        }
    }

    private void loadMeThenMain() {
        runAsync(() -> api.get("/api/me"), data -> {
            me = data.optJSONObject("user");
            showMain();
            connectRealtime();
        }, error -> {
            session.clear();
            api.setToken("");
            showAuth(false);
        });
    }

    private void showAuth(boolean registerMode) {
        LinearLayout page = vertical();
        page.setPadding(dp(22), dp(34), dp(22), dp(22));
        page.setGravity(Gravity.CENTER_HORIZONTAL);
        page.setBackgroundColor(BG);

        TextView logo = text("本地聊天", 30, INK, true);
        TextView sub = text(registerMode ? "创建你的手机端账号" : "登录后开始聊天", 14, MUTED, false);
        EditText username = input("账号", false);
        EditText nickname = input("昵称", false);
        EditText password = input("密码", true);
        Button submit = primary(registerMode ? "注册并登录" : "登录");
        Button switchMode = ghost(registerMode ? "已有账号，去登录" : "没有账号，去注册");

        nickname.setVisibility(registerMode ? View.VISIBLE : View.GONE);
        page.addView(logo);
        page.addView(sub);
        addSpace(page, 22);
        page.addView(username, matchWrap());
        page.addView(nickname, matchWrap());
        page.addView(password, matchWrap());
        page.addView(submit, matchWrap());
        page.addView(switchMode, matchWrap());

        submit.setOnClickListener(v -> {
            JSONObject body = new JSONObject();
            try {
                body.put("username", username.getText().toString().trim());
                body.put("password", password.getText().toString());
                if (registerMode) body.put("nickname", nickname.getText().toString().trim());
            } catch (Exception ignored) {
            }
            String path = registerMode ? "/api/auth/register" : "/api/auth/login";
            runAsync(() -> api.post(path, body), data -> {
                String token = data.optString("token");
                session.saveToken(token);
                api.setToken(token);
                me = data.optJSONObject("user");
                showMain();
                connectRealtime();
            });
        });
        switchMode.setOnClickListener(v -> showAuth(!registerMode));
        setContentView(wrapScroll(page));
    }

    private void showMain() {
        root = vertical();
        root.setBackgroundColor(BG);

        LinearLayout top = horizontal();
        top.setPadding(dp(16), dp(18), dp(16), dp(10));
        top.setGravity(Gravity.CENTER_VERTICAL);
        title = text("消息", 22, INK, true);
        top.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        headerBadge = pill("全部已读");
        top.addView(headerBadge);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setVisibility(View.GONE);
        content = vertical();
        content.setPadding(dp(12), dp(8), dp(12), dp(8));
        nav = horizontal();
        nav.setPadding(dp(8), dp(8), dp(8), dp(12));
        nav.setGravity(Gravity.CENTER);

        root.addView(top);
        root.addView(progress, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));
        root.addView(wrapScroll(content), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        root.addView(nav);
        setContentView(root);
        renderNav();
        selectTab("chats");
    }

    private void renderNav() {
        nav.removeAllViews();
        addNav("chats", "消息");
        addNav("contacts", "联系人");
        addNav("groups", "群聊");
        addNav("moments", "动态");
        addNav("settings", "设置");
    }

    private void addNav(String key, String label) {
        Button button = new Button(this);
        button.setText(label);
        button.setTextSize(12);
        button.setAllCaps(false);
        button.setTextColor(key.equals(activeTab) ? Color.WHITE : INK);
        button.setBackground(bg(key.equals(activeTab) ? PRIMARY : PANEL, LINE, dp(8)));
        button.setOnClickListener(v -> selectTab(key));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, dp(44), 1);
        params.setMargins(dp(4), 0, dp(4), 0);
        nav.addView(button, params);
    }

    private void selectTab(String tab) {
        activeTab = tab;
        currentChatReload = null;
        renderNav();
        if ("chats".equals(tab)) loadConversations();
        if ("contacts".equals(tab)) {
            setHeaderBadge("我的");
            loadContacts();
        }
        if ("groups".equals(tab)) {
            setHeaderBadge("我的");
            loadGroups();
        }
        if ("moments".equals(tab)) {
            setHeaderBadge("我的");
            loadMoments();
        }
        if ("settings".equals(tab)) {
            setHeaderBadge("我的");
            showSettings();
        }
    }

    private void connectRealtime() {
        String token = session.token();
        if (!token.isEmpty()) realtimeClient.connect(token);
    }

    private void handleRealtimeMessage(JSONObject message) {
        String senderId = message.optString("senderId");
        boolean fromMe = me != null && me.optString("id").equals(senderId);
        if (!fromMe) {
            JSONObject sender = message.optJSONObject("sender");
            String senderName = sender == null ? "新消息" : sender.optString("nickname", "新消息");
            notificationHelper.show(senderName, message.optString("content", "[图片]"));
        }
        if (currentChatReload != null) {
            currentChatReload.run();
        } else if ("chats".equals(activeTab)) {
            loadConversations();
        }
    }

    private void handleRealtimeNotification(JSONObject notification) {
        notificationHelper.show(notification.optString("title", "新通知"), notification.optString("content", ""));
        if ("contacts".equals(activeTab)) loadContacts();
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) return;
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2001);
    }

    private void updateUnreadSummary(int totalUnread) {
        setHeaderBadge(totalUnread > 0 ? "未读 " + totalUnread : "全部已读");
    }

    private void setHeaderBadge(String value) {
        if (headerBadge != null) headerBadge.setText(value);
    }

    private void loadConversations() {
        title.setText("消息");
        setLoading(true);
        runAsync(() -> api.get("/api/conversations"), data -> {
            setLoading(false);
            content.removeAllViews();
            JSONArray items = data.optJSONArray("conversations");
            if (isEmpty(items)) {
                updateUnreadSummary(0);
                empty("暂无会话");
                return;
            }
            int totalUnread = 0;
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item != null) totalUnread += item.optInt("unreadCount", 0);
            }
            updateUnreadSummary(totalUnread);
            forEach(items, item -> {
                LinearLayout row = conversationRow(item);
                row.setOnClickListener(v -> openChat(item));
                content.addView(row);
            });
        });
    }

    private LinearLayout conversationRow(JSONObject item) {
        LinearLayout row = horizontal();
        row.setPadding(dp(12), dp(10), dp(12), dp(10));
        row.setBackground(bg(PANEL, LINE, dp(12)));
        LinearLayout.LayoutParams rowParams = matchWrap();
        rowParams.setMargins(0, dp(4), 0, dp(8));
        row.setLayoutParams(rowParams);

        JSONObject avatarUser = item.optJSONObject("avatarUser");
        View avatar = avatar(avatarUser, item.optString("name", "会话"), 46);
        row.addView(avatar, new LinearLayout.LayoutParams(dp(46), dp(46)));

        LinearLayout mainInfo = vertical();
        mainInfo.setPadding(dp(10), 0, dp(8), 0);
        TextView name = text(item.optString("name", "会话"), 16, INK, true);
        String lastText = item.optString("lastMessageText", "还没有消息");
        TextView last = text(lastText == null || lastText.isEmpty() ? "还没有消息" : lastText, 13, MUTED, false);
        last.setSingleLine(true);
        mainInfo.addView(name);
        mainInfo.addView(last);
        row.addView(mainInfo, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

        LinearLayout side = vertical();
        side.setGravity(Gravity.CENTER_HORIZONTAL);
        int unread = item.optInt("unreadCount", 0);
        if (unread > 0) {
            TextView badge = pill(String.valueOf(unread));
            badge.setGravity(Gravity.CENTER);
            side.addView(badge, new LinearLayout.LayoutParams(dp(28), dp(28)));
        }
        Button manage = ghost("管理");
        manage.setTextSize(12);
        manage.setOnClickListener(v -> showConversationActions(item));
        side.addView(manage, new LinearLayout.LayoutParams(dp(58), dp(36)));
        row.addView(side);
        return row;
    }

    private void showConversationActions(JSONObject conversation) {
        String id = conversation.optString("id");
        boolean pinned = conversation.optBoolean("pinned");
        boolean muted = conversation.optBoolean("muted");
        String[] actions = {
            pinned ? "取消置顶" : "置顶会话",
            muted ? "关闭免打扰" : "消息免打扰",
            "隐藏会话"
        };
        new AlertDialog.Builder(this)
            .setTitle(conversation.optString("name", "会话管理"))
            .setItems(actions, (dialog, which) -> {
                if (which == 0) {
                    runAsync(() -> api.patch("/api/conversations/settings", json("id", id).put("pinned", !pinned)), ok -> loadConversations());
                } else if (which == 1) {
                    runAsync(() -> api.patch("/api/conversations/settings", json("id", id).put("muted", !muted)), ok -> loadConversations());
                } else {
                    new AlertDialog.Builder(this)
                        .setTitle("隐藏会话")
                        .setMessage("隐藏后不会删除聊天记录，收到新消息后会重新出现。")
                        .setNegativeButton("取消", null)
                        .setPositiveButton("隐藏", (d, w) -> runAsync(() -> api.delete("/api/conversations/" + id), ok -> loadConversations()))
                        .show();
                }
            })
            .show();
    }

    private void openChat(JSONObject conversation) {
        activeTab = "";
        nav.removeAllViews();
        title.setText(conversation.optString("name", "聊天"));
        setHeaderBadge("聊天中");
        content.removeAllViews();
        Button back = ghost("返回消息列表");
        back.setOnClickListener(v -> {
            currentChatReload = null;
            renderNav();
            selectTab("chats");
        });
        content.addView(back, matchWrap());

        LinearLayout messages = vertical();
        content.addView(messages);
        LinearLayout composer = horizontal();
        EditText input = input("输入消息", false);
        Button image = ghost("图片");
        Button send = primary("发送");
        composer.addView(input, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        composer.addView(image, new LinearLayout.LayoutParams(dp(72), dp(48)));
        composer.addView(send, new LinearLayout.LayoutParams(dp(78), dp(48)));
        content.addView(composer);

        Runnable loadMessages = () -> {
            String type = conversation.optString("type");
            String path = "group".equals(type)
                ? "/api/groups/" + conversation.optString("id") + "/messages"
                : "/api/messages/direct/" + conversation.optString("targetId");
            runAsync(() -> api.get(path), data -> {
                messages.removeAllViews();
                JSONArray list = data.optJSONArray("messages");
                forEach(list, message -> {
                    messages.addView(chatMessageRow(message));
                });
                markMessagesRead(list);
            });
        };
        currentChatReload = loadMessages;
        loadMessages.run();

        send.setOnClickListener(v -> {
            String text = input.getText().toString().trim();
            if (text.isEmpty()) return;
            String type = conversation.optString("type");
            JSONObject body = json("content", text);
            Callable<JSONObject> task = "group".equals(type)
                ? () -> api.post("/api/groups/" + conversation.optString("id") + "/messages", body)
                : () -> api.post("/api/messages/direct", body.put("receiverId", conversation.optString("targetId")));
            runAsync(task, ignored -> {
                input.setText("");
                loadMessages.run();
            });
        });
        image.setOnClickListener(v -> {
            pendingUploadMode = "chat";
            pendingUploadConversation = conversation;
            pickImage();
        });
    }

    private void markMessagesRead(JSONArray messages) {
        if (messages == null || me == null) return;
        JSONArray messageIds = new JSONArray();
        for (int i = 0; i < messages.length(); i++) {
            JSONObject message = messages.optJSONObject(i);
            if (message == null) continue;
            if (me.optString("id").equals(message.optString("senderId"))) continue;
            messageIds.put(message.optString("id"));
        }
        if (messageIds.length() == 0) return;
        executor.submit(() -> {
            try {
                api.post("/api/messages/read", json("messageIds", messageIds));
            } catch (Exception ignored) {
            }
        });
    }

    private LinearLayout chatMessageRow(JSONObject message) {
        boolean mine = me != null && me.optString("id").equals(message.optString("senderId"));
        JSONObject sender = message.optJSONObject("sender");
        String senderName = sender == null ? "用户" : sender.optString("nickname", "用户");

        LinearLayout row = horizontal();
        row.setGravity(mine ? Gravity.RIGHT : Gravity.LEFT);
        row.setPadding(0, dp(6), 0, dp(6));
        row.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        View avatarView = avatar(mine ? me : sender, senderName, 36);
        LinearLayout bubbleStack = vertical();
        bubbleStack.setPadding(dp(8), 0, dp(8), 0);
        TextView name = text(mine ? "" : senderName, 11, MUTED, false);
        if (!mine) bubbleStack.addView(name);

        View bubble;
        if ("image".equals(message.optString("messageType")) && !message.optString("imageUrl", "").isEmpty()) {
            ImageView image = remoteImage(message.optString("imageUrl"), 160, 160);
            image.setPadding(dp(2), dp(2), dp(2), dp(2));
            image.setBackground(bg(mine ? PRIMARY : PANEL, LINE, dp(12)));
            bubble = image;
        } else {
            TextView textBubble = text(message.optString("content", ""), 15, mine ? Color.WHITE : INK, false);
            textBubble.setPadding(dp(12), dp(9), dp(12), dp(9));
            textBubble.setBackground(bg(mine ? PRIMARY : PANEL, LINE, dp(14)));
            textBubble.setMaxWidth(dp(236));
            bubble = textBubble;
        }
        bubbleStack.addView(bubble);
        if (mine) {
            bubble.setOnLongClickListener(v -> {
                confirmDeleteMessage(message.optString("id"));
                return true;
            });
        }
        TextView time = text(friendlyTime(message.optString("createdAt", "")), 10, MUTED, false);
        time.setGravity(mine ? Gravity.RIGHT : Gravity.LEFT);
        bubbleStack.addView(time);

        if (mine) {
            row.addView(bubbleStack, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            row.addView(avatarView, new LinearLayout.LayoutParams(dp(36), dp(36)));
        } else {
            row.addView(avatarView, new LinearLayout.LayoutParams(dp(36), dp(36)));
            row.addView(bubbleStack, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }
        return row;
    }

    private void confirmDeleteMessage(String id) {
        new AlertDialog.Builder(this)
            .setTitle("撤回消息")
            .setMessage("确定撤回这条消息吗？")
            .setNegativeButton("取消", null)
            .setPositiveButton("撤回", (dialog, which) -> runAsync(() -> api.delete("/api/messages/" + id), ok -> {
                if (currentChatReload != null) currentChatReload.run();
            }))
            .show();
    }

    private void loadContacts() {
        title.setText("联系人");
        content.removeAllViews();
        LinearLayout search = horizontal();
        EditText keyword = input("搜索账号或昵称", false);
        Button searchBtn = primary("搜索");
        search.addView(keyword, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        search.addView(searchBtn, new LinearLayout.LayoutParams(dp(82), dp(48)));
        content.addView(search);
        LinearLayout results = vertical();
        content.addView(results);
        content.addView(section("好友申请"));
        LinearLayout requestBox = vertical();
        content.addView(requestBox);
        searchBtn.setOnClickListener(v -> {
            String q = encode(keyword.getText().toString().trim());
            if (q.isEmpty()) return;
            runAsync(() -> api.get("/api/users/search?q=" + q), data -> {
                results.removeAllViews();
                forEach(data.optJSONArray("users"), user -> {
                    LinearLayout row = card();
                    LinearLayout line = horizontal();
                    line.addView(avatar(user, "用户", 42), new LinearLayout.LayoutParams(dp(42), dp(42)));
                    LinearLayout info = vertical();
                    info.setPadding(dp(10), 0, dp(8), 0);
                    info.addView(text(user.optString("nickname", "用户"), 16, INK, true));
                    info.addView(text(user.optString("username", ""), 13, MUTED, false));
                    line.addView(info, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
                    Button add = ghost("加好友");
                    add.setOnClickListener(x -> runAsync(() -> api.post("/api/friends/requests", json("toUserId", user.optString("id")).put("message", "你好，加个好友吧")), ok -> toast("已发送好友申请")));
                    line.addView(add, new LinearLayout.LayoutParams(dp(82), dp(42)));
                    row.addView(line);
                    results.addView(row);
                });
            });
        });
        runAsync(() -> api.get("/api/friends/requests"), data -> {
            requestBox.removeAllViews();
            boolean[] hasPending = {false};
            forEach(data.optJSONArray("requests"), request -> {
                if (!"pending".equals(request.optString("status"))) return;
                if (me == null || !me.optString("id").equals(request.optString("toUserId"))) return;
                hasPending[0] = true;
                JSONObject fromUser = request.optJSONObject("fromUser");
                LinearLayout row = card();
                LinearLayout line = horizontal();
                line.addView(avatar(fromUser, "用户", 42), new LinearLayout.LayoutParams(dp(42), dp(42)));
                LinearLayout info = vertical();
                info.setPadding(dp(10), 0, 0, 0);
                info.addView(text(fromUser == null ? "用户" : fromUser.optString("nickname", "用户"), 16, INK, true));
                info.addView(text(request.optString("message", "请求添加你为好友"), 13, MUTED, false));
                line.addView(info, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
                row.addView(line);
                LinearLayout actions = horizontal();
                Button accept = primary("同意");
                Button reject = ghost("拒绝");
                accept.setOnClickListener(v -> handleFriendRequest(request.optString("id"), "accept"));
                reject.setOnClickListener(v -> handleFriendRequest(request.optString("id"), "reject"));
                actions.addView(accept, new LinearLayout.LayoutParams(0, dp(42), 1));
                actions.addView(reject, new LinearLayout.LayoutParams(0, dp(42), 1));
                row.addView(actions);
                requestBox.addView(row);
            });
            if (!hasPending[0]) requestBox.addView(text("暂无待处理申请", 14, MUTED, false));
        });
        runAsync(() -> api.get("/api/friends"), data -> {
            content.addView(section("我的好友"));
            forEach(data.optJSONArray("friends"), friend -> {
                LinearLayout row = card();
                LinearLayout line = horizontal();
                line.addView(avatar(friend, "好友", 42), new LinearLayout.LayoutParams(dp(42), dp(42)));
                LinearLayout info = vertical();
                info.setPadding(dp(10), 0, 0, 0);
                info.addView(text(friend.optString("displayName", friend.optString("nickname", "好友")), 16, INK, true));
                info.addView(text(friend.optString("signature", friend.optString("username", "")), 13, MUTED, false));
                line.addView(info, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
                row.addView(line);
                LinearLayout actions = horizontal();
                Button remark = ghost("备注");
                Button delete = ghost("删除");
                Button block = ghost("拉黑");
                remark.setOnClickListener(v -> showFriendRemarkDialog(friend));
                delete.setOnClickListener(v -> confirmDeleteFriend(friend));
                block.setOnClickListener(v -> confirmBlockFriend(friend));
                actions.addView(remark, new LinearLayout.LayoutParams(0, dp(40), 1));
                actions.addView(delete, new LinearLayout.LayoutParams(0, dp(40), 1));
                actions.addView(block, new LinearLayout.LayoutParams(0, dp(40), 1));
                row.addView(actions);
                content.addView(row);
            });
        });
    }

    private void handleFriendRequest(String id, String action) {
        runAsync(() -> api.post("/api/friends/requests/" + id + "/" + action, new JSONObject()), data -> {
            toast("accept".equals(action) ? "已添加好友" : "已拒绝");
            loadContacts();
        });
    }

    private void showFriendRemarkDialog(JSONObject friend) {
        EditText input = input("好友备注", false);
        input.setText(friend.optString("remark", friend.optString("displayName", "")));
        new AlertDialog.Builder(this)
            .setTitle("设置备注")
            .setView(input)
            .setNegativeButton("取消", null)
            .setPositiveButton("保存", (dialog, which) -> runAsync(
                () -> api.patch("/api/friends/" + friend.optString("id") + "/profile", json("remark", input.getText().toString().trim())),
                ok -> loadContacts()
            ))
            .show();
    }

    private void confirmDeleteFriend(JSONObject friend) {
        new AlertDialog.Builder(this)
            .setTitle("删除好友")
            .setMessage("确定删除 " + friend.optString("displayName", friend.optString("nickname", "好友")) + " 吗？")
            .setNegativeButton("取消", null)
            .setPositiveButton("删除", (dialog, which) -> runAsync(() -> api.delete("/api/friends/" + friend.optString("id")), ok -> loadContacts()))
            .show();
    }

    private void confirmBlockFriend(JSONObject friend) {
        new AlertDialog.Builder(this)
            .setTitle("拉黑用户")
            .setMessage("拉黑后双方将无法互相发送好友申请或消息。")
            .setNegativeButton("取消", null)
            .setPositiveButton("拉黑", (dialog, which) -> runAsync(() -> api.post("/api/blocks/" + friend.optString("id"), new JSONObject()), ok -> loadContacts()))
            .show();
    }

    private void loadGroups() {
        title.setText("群聊");
        content.removeAllViews();
        LinearLayout create = card();
        EditText name = input("新群名称", false);
        Button createBtn = primary("创建群聊");
        LinearLayout friendPicker = vertical();
        Set<String> selectedMemberIds = new HashSet<>();
        create.addView(name, matchWrap());
        create.addView(section("选择好友"));
        create.addView(friendPicker);
        create.addView(createBtn, matchWrap());
        content.addView(create);
        createBtn.setOnClickListener(v -> {
            String value = name.getText().toString().trim();
            if (value.isEmpty()) return;
            JSONArray memberIds = new JSONArray();
            for (String id : selectedMemberIds) memberIds.put(id);
            runAsync(() -> api.post("/api/groups", json("name", value).put("announcement", "").put("memberIds", memberIds)), data -> {
                toast("群聊已创建");
                loadGroups();
            });
        });
        runAsync(() -> api.get("/api/friends"), data -> {
            friendPicker.removeAllViews();
            JSONArray friends = data.optJSONArray("friends");
            if (isEmpty(friends)) {
                friendPicker.addView(text("暂无好友，可先创建只有自己的群", 13, MUTED, false));
                return;
            }
            forEach(friends, friend -> {
                CheckBox checkbox = new CheckBox(this);
                checkbox.setText(friend.optString("displayName", friend.optString("nickname", "好友")));
                checkbox.setTextSize(15);
                checkbox.setTextColor(INK);
                checkbox.setPadding(0, dp(4), 0, dp(4));
                checkbox.setOnCheckedChangeListener((buttonView, checked) -> {
                    String id = friend.optString("id");
                    if (checked) selectedMemberIds.add(id);
                    else selectedMemberIds.remove(id);
                });
                friendPicker.addView(checkbox);
            });
        });
        runAsync(() -> api.get("/api/groups"), data -> {
            JSONArray groups = data.optJSONArray("groups");
            if (isEmpty(groups)) empty("暂无群聊");
            forEach(groups, group -> {
                LinearLayout row = card();
                LinearLayout line = horizontal();
                line.addView(avatar(null, group.optString("name", "群聊"), 42), new LinearLayout.LayoutParams(dp(42), dp(42)));
                LinearLayout info = vertical();
                info.setPadding(dp(10), 0, 0, 0);
                info.addView(text(group.optString("name", "群聊"), 16, INK, true));
                info.addView(text(group.optString("announcement", "暂无公告"), 13, MUTED, false));
                line.addView(info, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
                row.addView(line);
                LinearLayout actions = horizontal();
                Button edit = ghost("编辑");
                Button invite = ghost("邀请");
                Button leave = ghost("退出");
                edit.setOnClickListener(v -> showGroupEditDialog(group));
                invite.setOnClickListener(v -> showGroupInviteDialog(group));
                leave.setOnClickListener(v -> confirmLeaveGroup(group));
                actions.addView(edit, new LinearLayout.LayoutParams(0, dp(40), 1));
                actions.addView(invite, new LinearLayout.LayoutParams(0, dp(40), 1));
                actions.addView(leave, new LinearLayout.LayoutParams(0, dp(40), 1));
                row.addView(actions);
                JSONObject conversation = json("type", "group");
                try {
                    conversation.put("id", group.optString("id"));
                    conversation.put("name", group.optString("name"));
                } catch (Exception ignored) {
                }
                row.setOnClickListener(v -> openChat(conversation));
                content.addView(row);
            });
        });
    }

    private void showGroupEditDialog(JSONObject group) {
        LinearLayout form = vertical();
        EditText name = input("群名称", false);
        EditText announcement = input("群公告", false);
        name.setText(group.optString("name", ""));
        announcement.setText(group.optString("announcement", ""));
        form.addView(name, matchWrap());
        form.addView(announcement, matchWrap());
        new AlertDialog.Builder(this)
            .setTitle("编辑群聊")
            .setView(form)
            .setNegativeButton("取消", null)
            .setPositiveButton("保存", (dialog, which) -> runAsync(
                () -> api.patch("/api/groups/" + group.optString("id"), json("name", name.getText().toString().trim()).put("announcement", announcement.getText().toString().trim())),
                ok -> loadGroups()
            ))
            .show();
    }

    private void showGroupInviteDialog(JSONObject group) {
        LinearLayout list = vertical();
        Set<String> selectedIds = new HashSet<>();
        new AlertDialog.Builder(this)
            .setTitle("邀请好友")
            .setView(list)
            .setNegativeButton("取消", null)
            .setPositiveButton("邀请", (dialog, which) -> {
                JSONArray ids = new JSONArray();
                for (String id : selectedIds) ids.put(id);
                runAsync(() -> api.post("/api/groups/" + group.optString("id") + "/members", json("userIds", ids)), ok -> toast("已邀请"));
            })
            .show();
        runAsync(() -> api.get("/api/friends"), data -> {
            list.removeAllViews();
            JSONArray friends = data.optJSONArray("friends");
            if (isEmpty(friends)) {
                list.addView(text("暂无可邀请好友", 14, MUTED, false));
                return;
            }
            forEach(friends, friend -> {
                CheckBox checkbox = new CheckBox(this);
                checkbox.setText(friend.optString("displayName", friend.optString("nickname", "好友")));
                checkbox.setTextColor(INK);
                checkbox.setTextSize(15);
                checkbox.setOnCheckedChangeListener((buttonView, checked) -> {
                    String id = friend.optString("id");
                    if (checked) selectedIds.add(id);
                    else selectedIds.remove(id);
                });
                list.addView(checkbox);
            });
        });
    }

    private void confirmLeaveGroup(JSONObject group) {
        new AlertDialog.Builder(this)
            .setTitle("退出群聊")
            .setMessage("确定退出 " + group.optString("name", "群聊") + " 吗？")
            .setNegativeButton("取消", null)
            .setPositiveButton("退出", (dialog, which) -> runAsync(() -> api.delete("/api/groups/" + group.optString("id") + "/members/me"), ok -> loadGroups()))
            .show();
    }

    private void loadMoments() {
        title.setText("动态");
        content.removeAllViews();
        Button toggleComposer = primary("+ 发布动态");
        LinearLayout composerBox = card();
        EditText composer = input("这一刻想说什么", false);
        Button publish = primary("发布文字");
        Button publishImage = ghost("发布图片");
        composerBox.addView(composer, matchWrap());
        LinearLayout publishActions = horizontal();
        publishActions.addView(publish, new LinearLayout.LayoutParams(0, dp(44), 1));
        publishActions.addView(publishImage, new LinearLayout.LayoutParams(0, dp(44), 1));
        composerBox.addView(publishActions);
        composerBox.setVisibility(View.GONE);
        content.addView(toggleComposer, matchWrap());
        content.addView(composerBox);
        toggleComposer.setOnClickListener(v -> composerBox.setVisibility(composerBox.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE));
        publish.setOnClickListener(v -> {
            String value = composer.getText().toString().trim();
            if (value.isEmpty()) return;
            runAsync(() -> api.post("/api/moments", json("content", value).put("visibility", "friends")), data -> {
                toast("已发布");
                loadMoments();
            });
        });
        publishImage.setOnClickListener(v -> {
            pendingUploadMode = "moment";
            pendingUploadConversation = null;
            pickImage();
        });
        runAsync(() -> api.get("/api/moments"), data -> {
            JSONArray moments = data.optJSONArray("moments");
            if (isEmpty(moments)) {
                empty("暂无动态");
                return;
            }
            forEach(data.optJSONArray("moments"), moment -> {
                content.addView(momentRow(moment));
            });
        });
    }

    private LinearLayout momentRow(JSONObject moment) {
        LinearLayout row = card();
        JSONObject user = moment.optJSONObject("user");
        LinearLayout header = horizontal();
        header.addView(avatar(user, "用户", 42), new LinearLayout.LayoutParams(dp(42), dp(42)));
        LinearLayout info = vertical();
        info.setPadding(dp(10), 0, 0, 0);
        info.addView(text(user == null ? "用户" : user.optString("nickname", "用户"), 16, INK, true));
        info.addView(text(friendlyTime(moment.optString("createdAt", "")), 12, MUTED, false));
        header.addView(info, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        boolean mine = me != null && me.optString("id").equals(moment.optString("userId"));
        if (mine) {
            Button delete = ghost("删除");
            delete.setOnClickListener(v -> confirmDeleteMoment(moment.optString("id")));
            header.addView(delete, new LinearLayout.LayoutParams(dp(72), dp(40)));
        }
        row.addView(header);

        String contentText = moment.optString("content", "");
        if (!contentText.isEmpty()) {
            TextView body = text(contentText, 15, INK, false);
            body.setPadding(dp(52), dp(8), 0, dp(4));
            row.addView(body);
        }
        JSONArray imageUrls = moment.optJSONArray("imageUrls");
        if (imageUrls != null && imageUrls.length() > 0) {
            LinearLayout imageLine = horizontal();
            imageLine.setPadding(dp(52), dp(6), 0, dp(6));
            int count = Math.min(imageUrls.length(), 3);
            for (int i = 0; i < count; i++) {
                ImageView image = remoteImage(imageUrls.optString(i), 86, 86);
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(dp(86), dp(86));
                params.setMargins(0, 0, dp(6), 0);
                imageLine.addView(image, params);
            }
            row.addView(imageLine);
        }

        JSONArray likes = moment.optJSONArray("likes");
        if (!isEmpty(likes)) {
            LinearLayout likeLine = horizontal();
            likeLine.setPadding(dp(52), dp(6), 0, dp(2));
            likeLine.addView(text("赞", 13, MUTED, true));
            forEach(likes, like -> {
                JSONObject likeUser = like.optJSONObject("user");
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(dp(24), dp(24));
                params.setMargins(dp(6), 0, 0, 0);
                likeLine.addView(avatar(likeUser, "赞", 24), params);
            });
            row.addView(likeLine);
        }

        final String[] replyToId = {""};
        final String[] replyToName = {""};
        JSONArray comments = moment.optJSONArray("comments");
        if (!isEmpty(comments)) {
            LinearLayout commentBox = vertical();
            commentBox.setPadding(dp(52), dp(4), 0, dp(4));
            forEach(comments, comment -> {
                JSONObject commentUser = comment.optJSONObject("user");
                JSONObject replyTo = comment.optJSONObject("replyTo");
                String name = commentUser == null ? "用户" : commentUser.optString("nickname", "用户");
                String target = replyTo == null || replyTo.optJSONObject("user") == null
                    ? ""
                    : " 回复 " + replyTo.optJSONObject("user").optString("nickname", "用户");
                LinearLayout commentLine = horizontal();
                commentLine.setPadding(0, dp(3), 0, dp(3));
                commentLine.addView(avatar(commentUser, "评", 28), new LinearLayout.LayoutParams(dp(28), dp(28)));
                LinearLayout texts = vertical();
                texts.setPadding(dp(8), 0, 0, 0);
                texts.addView(text(name + target + " · " + friendlyTime(comment.optString("createdAt", "")), 12, MUTED, false));
                texts.addView(text(comment.optString("content", ""), 14, INK, false));
                commentLine.addView(texts, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
                commentLine.setOnClickListener(v -> {
                    replyToId[0] = comment.optString("id");
                    replyToName[0] = name;
                    toast("正在回复 " + name);
                });
                commentBox.addView(commentLine);
            });
            row.addView(commentBox);
        }

        LinearLayout actions = horizontal();
        actions.setPadding(dp(52), dp(6), 0, 0);
        Button like = ghost("赞");
        Button reply = ghost("评论");
        actions.addView(like, new LinearLayout.LayoutParams(0, dp(42), 1));
        actions.addView(reply, new LinearLayout.LayoutParams(0, dp(42), 1));
        row.addView(actions);
        like.setOnClickListener(v -> runAsync(() -> api.post("/api/moments/" + moment.optString("id") + "/like", new JSONObject()), ok -> loadMoments()));

        EditText commentInput = input("写评论", false);
        commentInput.setSingleLine(true);
        commentInput.setImeOptions(EditorInfo.IME_ACTION_SEND);
        Button sendComment = primary("发送");
        LinearLayout commentComposer = horizontal();
        commentComposer.setVisibility(View.GONE);
        commentComposer.addView(commentInput, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        commentComposer.addView(sendComment, new LinearLayout.LayoutParams(dp(72), dp(48)));
        reply.setOnClickListener(v -> {
            commentComposer.setVisibility(View.VISIBLE);
            commentInput.setHint(replyToName[0].isEmpty() ? "写评论" : "回复 " + replyToName[0]);
            commentInput.requestFocus();
        });
        sendComment.setOnClickListener(v -> sendMomentComment(moment, commentInput, replyToId[0]));
        commentInput.setOnEditorActionListener((view, actionId, event) -> {
            if (actionId != EditorInfo.IME_ACTION_SEND) return false;
            sendMomentComment(moment, commentInput, replyToId[0]);
            return true;
        });
        row.addView(commentComposer, matchWrap());
        return row;
    }

    private void sendMomentComment(JSONObject moment, EditText commentInput, String replyToId) {
        String value = commentInput.getText().toString().trim();
        if (value.isEmpty()) return;
        JSONObject body = json("content", value);
        if (replyToId != null && !replyToId.isEmpty()) {
            try {
                body.put("replyToId", replyToId);
            } catch (Exception ignored) {
            }
        }
        runAsync(() -> api.post("/api/moments/" + moment.optString("id") + "/comments", body), ok -> loadMoments());
    }

    private void confirmDeleteMoment(String id) {
        new AlertDialog.Builder(this)
            .setTitle("删除动态")
            .setMessage("确定删除这条动态吗？")
            .setNegativeButton("取消", null)
            .setPositiveButton("删除", (dialog, which) -> runAsync(() -> api.delete("/api/moments/" + id), ok -> loadMoments()))
            .show();
    }

    private void showSettings() {
        title.setText("设置");
        content.removeAllViews();
        LinearLayout profile = card();
        profile.setGravity(Gravity.CENTER_HORIZONTAL);
        profile.addView(avatar(me, "我", 72), new LinearLayout.LayoutParams(dp(72), dp(72)));
        profile.addView(text(me == null ? "我" : me.optString("nickname", "我"), 18, INK, true));
        profile.addView(text(me == null ? "" : me.optString("username", ""), 13, MUTED, false));
        content.addView(profile);
        EditText nickname = input("昵称", false);
        EditText bio = input("个人简介", false);
        EditText signature = input("个性签名", false);
        nickname.setText(me == null ? "" : me.optString("nickname", ""));
        bio.setText(me == null ? "" : me.optString("bio", ""));
        signature.setText(me == null ? "" : me.optString("signature", ""));
        JSONObject privacy = me == null ? null : me.optJSONObject("privacy");
        JSONObject settings = me == null ? null : me.optJSONObject("settings");
        CheckBox allowSearch = new CheckBox(this);
        CheckBox showOnline = new CheckBox(this);
        CheckBox doNotDisturb = new CheckBox(this);
        allowSearch.setText("允许别人搜索到我");
        showOnline.setText("显示在线状态");
        doNotDisturb.setText("消息免打扰");
        allowSearch.setTextColor(INK);
        showOnline.setTextColor(INK);
        doNotDisturb.setTextColor(INK);
        allowSearch.setChecked(privacy == null || privacy.optBoolean("allowSearch", true));
        showOnline.setChecked(privacy == null || privacy.optBoolean("showOnline", true));
        doNotDisturb.setChecked(settings != null && settings.optBoolean("doNotDisturb", false));
        Button save = primary("保存资料");
        Button avatar = ghost("上传头像");
        Button password = ghost("修改密码");
        Button notifications = ghost("系统通知");
        Button search = ghost("全局搜索");
        Button logout = ghost("退出登录");
        content.addView(nickname, matchWrap());
        content.addView(bio, matchWrap());
        content.addView(signature, matchWrap());
        content.addView(allowSearch);
        content.addView(showOnline);
        content.addView(doNotDisturb);
        content.addView(save, matchWrap());
        content.addView(avatar, matchWrap());
        content.addView(password, matchWrap());
        content.addView(notifications, matchWrap());
        content.addView(search, matchWrap());
        content.addView(logout, matchWrap());
        save.setOnClickListener(v -> runAsync(() -> {
            JSONObject privacyBody = json("allowSearch", allowSearch.isChecked()).put("showOnline", showOnline.isChecked());
            JSONObject settingsBody = json("doNotDisturb", doNotDisturb.isChecked());
            return api.patch("/api/me", json("nickname", nickname.getText().toString())
                .put("bio", bio.getText().toString())
                .put("signature", signature.getText().toString())
                .put("privacy", privacyBody)
                .put("settings", settingsBody));
        }, data -> {
            me = data.optJSONObject("user");
            toast("已保存");
        }));
        avatar.setOnClickListener(v -> {
            pendingUploadMode = "avatar";
            pendingUploadConversation = null;
            pickImage();
        });
        password.setOnClickListener(v -> showChangePasswordDialog());
        notifications.setOnClickListener(v -> showNotifications());
        search.setOnClickListener(v -> showGlobalSearch());
        logout.setOnClickListener(v -> {
            runAsync(() -> api.post("/api/auth/logout", new JSONObject()), ignored -> {});
            realtimeClient.disconnect();
            session.clear();
            api.setToken("");
            showAuth(false);
        });
    }

    private void showChangePasswordDialog() {
        LinearLayout form = vertical();
        EditText oldPassword = input("原密码", true);
        EditText newPassword = input("新密码，至少 6 位", true);
        form.addView(oldPassword, matchWrap());
        form.addView(newPassword, matchWrap());
        new AlertDialog.Builder(this)
            .setTitle("修改密码")
            .setView(form)
            .setNegativeButton("取消", null)
            .setPositiveButton("保存", (dialog, which) -> runAsync(
                () -> api.post("/api/me/password", json("oldPassword", oldPassword.getText().toString()).put("newPassword", newPassword.getText().toString())),
                ok -> toast("密码已修改")
            ))
            .show();
    }

    private void showNotifications() {
        title.setText("系统通知");
        content.removeAllViews();
        Button back = ghost("返回设置");
        Button markRead = primary("全部已读");
        back.setOnClickListener(v -> showSettings());
        markRead.setOnClickListener(v -> runAsync(() -> api.post("/api/notifications/read", new JSONObject()), ok -> showNotifications()));
        content.addView(back, matchWrap());
        content.addView(markRead, matchWrap());
        runAsync(() -> api.get("/api/notifications"), data -> {
            JSONArray list = data.optJSONArray("notifications");
            if (isEmpty(list)) {
                empty("暂无通知");
                return;
            }
            forEach(list, item -> {
                LinearLayout row = card();
                row.addView(text((item.optBoolean("read") ? "" : "未读 · ") + item.optString("title", "通知"), 16, INK, true));
                row.addView(text(item.optString("content", ""), 14, MUTED, false));
                row.addView(text(friendlyTime(item.optString("createdAt", "")), 12, MUTED, false));
                content.addView(row);
            });
        });
    }

    private void showGlobalSearch() {
        title.setText("全局搜索");
        content.removeAllViews();
        Button back = ghost("返回设置");
        LinearLayout searchLine = horizontal();
        EditText keyword = input("搜索好友、群聊、消息、动态", false);
        Button searchBtn = primary("搜索");
        LinearLayout results = vertical();
        back.setOnClickListener(v -> showSettings());
        searchLine.addView(keyword, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        searchLine.addView(searchBtn, new LinearLayout.LayoutParams(dp(82), dp(48)));
        content.addView(back, matchWrap());
        content.addView(searchLine);
        content.addView(results);
        searchBtn.setOnClickListener(v -> {
            String q = encode(keyword.getText().toString().trim());
            if (q.isEmpty()) return;
            runAsync(() -> api.get("/api/search?q=" + q), data -> {
                results.removeAllViews();
                addSearchSection(results, "好友", data.optJSONArray("friends"), "nickname");
                addSearchSection(results, "群聊", data.optJSONArray("groups"), "name");
                addSearchSection(results, "聊天记录", data.optJSONArray("messages"), "content");
                addSearchSection(results, "动态", data.optJSONArray("moments"), "content");
            });
        });
    }

    private void addSearchSection(LinearLayout results, String label, JSONArray items, String field) {
        results.addView(section(label));
        if (isEmpty(items)) {
            results.addView(text("无结果", 13, MUTED, false));
            return;
        }
        forEach(items, item -> {
            LinearLayout row = card();
            row.addView(text(item.optString(field, "结果"), 15, INK, true));
            String time = item.optString("createdAt", "");
            if (!time.isEmpty()) row.addView(text(friendlyTime(time), 12, MUTED, false));
            results.addView(row);
        });
    }

    @Override
    protected void onDestroy() {
        realtimeClient.disconnect();
        executor.shutdownNow();
        super.onDestroy();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_IMAGE_REQUEST || resultCode != RESULT_OK || data == null || data.getData() == null) {
            pendingUploadMode = null;
            pendingUploadConversation = null;
            return;
        }
        handlePickedImage(data.getData());
    }

    private void pickImage() {
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.setType("image/*");
        startActivityForResult(Intent.createChooser(intent, "选择图片"), PICK_IMAGE_REQUEST);
    }

    private void handlePickedImage(Uri uri) {
        String mode = pendingUploadMode;
        JSONObject conversation = pendingUploadConversation;
        runAsync(() -> {
            JSONObject uploaded = api.upload(MainActivity.this, uri);
            String url = uploaded.optString("url");
            if ("chat".equals(mode) && conversation != null) {
                JSONObject body = json("content", "")
                    .put("messageType", "image")
                    .put("imageUrl", url);
                if ("group".equals(conversation.optString("type"))) {
                    return api.post("/api/groups/" + conversation.optString("id") + "/messages", body);
                }
                body.put("receiverId", conversation.optString("targetId"));
                return api.post("/api/messages/direct", body);
            }
            if ("avatar".equals(mode)) {
                return api.patch("/api/me", json("avatarUrl", url));
            }
            if ("moment".equals(mode)) {
                JSONArray images = new JSONArray();
                images.put(url);
                return api.post("/api/moments", json("content", "")
                    .put("visibility", "friends")
                    .put("imageUrls", images));
            }
            return uploaded;
        }, result -> {
            if ("chat".equals(mode)) {
                toast("图片消息已发送");
                if (currentChatReload != null) currentChatReload.run();
            } else if ("avatar".equals(mode)) {
                me = result.optJSONObject("user");
                toast("头像已更新");
                showSettings();
            } else if ("moment".equals(mode)) {
                toast("图片动态已发布");
                loadMoments();
            }
            pendingUploadMode = null;
            pendingUploadConversation = null;
        }, error -> {
            pendingUploadMode = null;
            pendingUploadConversation = null;
            toast(error.getMessage());
        });
    }

    private void runAsync(Callable<JSONObject> task) {
        runAsync(task, ignored -> {});
    }

    private void runAsync(Callable<JSONObject> task, Success success) {
        runAsync(task, success, error -> toast(error.getMessage()));
    }

    private void runAsync(Callable<JSONObject> task, Success success, Failure failure) {
        setLoading(true);
        executor.submit(() -> {
            try {
                JSONObject data = task.call();
                main.post(() -> {
                    setLoading(false);
                    success.handle(data);
                });
            } catch (Exception error) {
                main.post(() -> {
                    setLoading(false);
                    failure.handle(error);
                });
            }
        });
    }

    private interface Success {
        void handle(JSONObject data);
    }

    private interface Failure {
        void handle(Exception error);
    }

    private interface JsonItem {
        void handle(JSONObject item);
    }

    private void forEach(JSONArray array, JsonItem handler) {
        if (array == null) return;
        for (int i = 0; i < array.length(); i++) {
            JSONObject item = array.optJSONObject(i);
            if (item != null) handler.handle(item);
        }
    }

    private boolean isEmpty(JSONArray array) {
        return array == null || array.length() == 0;
    }

    private JSONObject json(String key, Object value) {
        JSONObject object = new JSONObject();
        try {
            object.put(key, value);
        } catch (Exception ignored) {
        }
        return object;
    }

    private String encode(String value) {
        try {
            return URLEncoder.encode(value, "UTF-8");
        } catch (Exception error) {
            return "";
        }
    }

    private String friendlyTime(String value) {
        if (value == null || value.isEmpty()) return "";
        String text = value.replace("T", " ");
        if (text.length() >= 16) return text.substring(5, 16);
        return text;
    }

    private LinearLayout vertical() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private LinearLayout horizontal() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.HORIZONTAL);
        layout.setGravity(Gravity.CENTER_VERTICAL);
        return layout;
    }

    private TextView text(String value, int sp, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(sp);
        view.setTextColor(color);
        view.setPadding(0, dp(3), 0, dp(3));
        if (bold) view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return view;
    }

    private TextView section(String value) {
        TextView view = text(value, 13, MUTED, true);
        view.setPadding(dp(4), dp(18), dp(4), dp(6));
        return view;
    }

    private TextView pill(String value) {
        TextView view = text(value, 13, Color.WHITE, true);
        view.setPadding(dp(10), dp(6), dp(10), dp(6));
        view.setBackground(bg(PRIMARY, PRIMARY, dp(20)));
        return view;
    }

    private View avatar(JSONObject user, String fallback, int sizeDp) {
        String avatarUrl = user == null ? "" : user.optString("avatarUrl", "");
        String name = user == null ? fallback : user.optString("nickname", fallback);
        if (avatarUrl != null && !avatarUrl.isEmpty()) {
            ImageView image = new ImageView(this);
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            image.setBackground(bg(PANEL, LINE, dp(sizeDp / 2)));
            if (Build.VERSION.SDK_INT >= 21) image.setClipToOutline(true);
            loadImage(image, avatarUrl);
            return image;
        }
        TextView view = text(initial(name), sizeDp >= 42 ? 17 : 14, Color.WHITE, true);
        view.setGravity(Gravity.CENTER);
        view.setBackground(bg(colorFor(name), colorFor(name), dp(sizeDp / 2)));
        return view;
    }

    private String initial(String value) {
        String text = value == null ? "" : value.trim();
        if (text.isEmpty()) return "聊";
        return text.substring(0, 1).toUpperCase();
    }

    private int colorFor(String value) {
        int[] colors = {
            Color.rgb(43, 111, 99),
            Color.rgb(59, 102, 168),
            Color.rgb(176, 93, 64),
            Color.rgb(130, 92, 164),
            Color.rgb(72, 129, 91)
        };
        return colors[Math.abs(String.valueOf(value).hashCode()) % colors.length];
    }

    private ImageView remoteImage(String url, int widthDp, int heightDp) {
        ImageView image = new ImageView(this);
        image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        image.setBackground(bg(Color.rgb(238, 238, 238), LINE, dp(8)));
        image.setAdjustViewBounds(true);
        loadImage(image, url);
        if (url != null && !url.isEmpty()) {
            image.setOnClickListener(v -> showImagePreview(url));
        }
        image.setLayoutParams(new LinearLayout.LayoutParams(dp(widthDp), dp(heightDp)));
        return image;
    }

    private void showImagePreview(String url) {
        ImageView preview = new ImageView(this);
        preview.setScaleType(ImageView.ScaleType.FIT_CENTER);
        preview.setAdjustViewBounds(true);
        preview.setBackgroundColor(Color.BLACK);
        int width = Math.max(dp(260), getResources().getDisplayMetrics().widthPixels - dp(48));
        int height = Math.max(dp(320), (int) (getResources().getDisplayMetrics().heightPixels * 0.68f));
        preview.setLayoutParams(new ViewGroup.LayoutParams(width, height));
        loadImage(preview, url);
        new AlertDialog.Builder(this)
            .setView(preview)
            .setPositiveButton("关闭", null)
            .show();
    }

    private void loadImage(ImageView view, String url) {
        String absolute = absoluteUrl(url);
        if (absolute.isEmpty()) return;
        executor.submit(() -> {
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(absolute).openConnection();
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(10000);
                try (InputStream input = connection.getInputStream()) {
                    Bitmap bitmap = BitmapFactory.decodeStream(input);
                    main.post(() -> view.setImageBitmap(bitmap));
                }
            } catch (Exception ignored) {
            }
        });
    }

    private String absoluteUrl(String url) {
        if (url == null || url.isEmpty()) return "";
        if (url.startsWith("http://") || url.startsWith("https://")) return url;
        String base = BuildConfig.CHAT_BASE_URL.endsWith("/")
            ? BuildConfig.CHAT_BASE_URL.substring(0, BuildConfig.CHAT_BASE_URL.length() - 1)
            : BuildConfig.CHAT_BASE_URL;
        return url.startsWith("/") ? base + url : base + "/" + url;
    }

    private EditText input(String hint, boolean password) {
        EditText input = new EditText(this);
        input.setHint(hint);
        input.setSingleLine(true);
        input.setTextColor(INK);
        input.setHintTextColor(MUTED);
        input.setTextSize(15);
        input.setPadding(dp(12), 0, dp(12), 0);
        input.setMinHeight(dp(48));
        input.setBackground(bg(PANEL, LINE, dp(8)));
        if (password) input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        return input;
    }

    private Button primary(String label) {
        Button button = button(label);
        button.setTextColor(Color.WHITE);
        button.setBackground(bg(PRIMARY, PRIMARY, dp(8)));
        return button;
    }

    private Button ghost(String label) {
        Button button = button(label);
        button.setTextColor(INK);
        button.setBackground(bg(PANEL, LINE, dp(8)));
        return button;
    }

    private Button button(String label) {
        Button button = new Button(this);
        button.setText(label);
        button.setTextSize(14);
        button.setAllCaps(false);
        return button;
    }

    private LinearLayout card() {
        LinearLayout card = vertical();
        card.setPadding(dp(14), dp(12), dp(14), dp(12));
        card.setBackground(bg(PANEL, LINE, dp(10)));
        LinearLayout.LayoutParams params = matchWrap();
        params.setMargins(0, dp(6), 0, dp(8));
        card.setLayoutParams(params);
        return card;
    }

    private GradientDrawable bg(int color, int stroke, int radius) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(radius);
        drawable.setStroke(dp(1), stroke);
        return drawable;
    }

    private ScrollView wrapScroll(View child) {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(child, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return scroll;
    }

    private LinearLayout.LayoutParams matchWrap() {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.setMargins(0, dp(6), 0, dp(6));
        return params;
    }

    private void addSpace(LinearLayout layout, int height) {
        View space = new View(this);
        layout.addView(space, new LinearLayout.LayoutParams(1, dp(height)));
    }

    private void empty(String message) {
        content.addView(text(message, 15, MUTED, false));
    }

    private void toast(String message) {
        Toast.makeText(this, message == null ? "操作失败" : message, Toast.LENGTH_SHORT).show();
    }

    private void setLoading(boolean loading) {
        if (progress != null) progress.setVisibility(loading ? View.VISIBLE : View.GONE);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
