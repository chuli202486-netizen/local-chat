# LocalChatMobile 原生 Android 客户端

这个目录是聊天系统的 Android Studio 手机端项目。

方向已经调整为原生 Android 体验，不再用 WebView 套网页。

## 当前已经接入的能力

- 登录、注册、登录态保存。
- 原生底部导航：消息、联系人、群聊、动态、设置。
- 会话列表读取真实后端数据。
- 单聊/群聊消息读取与文字发送。
- 单聊/群聊图片消息发送。
- Socket.IO 实时消息刷新。
- 新消息和系统通知会触发 Android 通知。
- 好友搜索与好友申请。
- 好友申请同意/拒绝。
- 好友列表。
- 群聊列表与创建群。
- 动态列表、发布动态、点赞、评论。
- 图片动态发布。
- 个人昵称和个性签名修改。
- 头像上传。
- 退出登录。

## 后端地址

默认使用 Android 模拟器地址：

```gradle
buildConfigField "String", "CHAT_BASE_URL", "\"http://10.0.2.2:3002\""
```

位置：

```text
app/build.gradle
```

真机调试时，把它改成电脑终端显示的局域网地址，例如：

```gradle
buildConfigField "String", "CHAT_BASE_URL", "\"http://192.168.0.4:3002\""
```

## 运行步骤

1. 在项目根目录启动后端：

```powershell
npm run dev
```

2. 打开 Android Studio。
3. Open `android-client` 文件夹。
4. 等待 Gradle Sync。
5. 选择模拟器或真机。
6. 点击 Run。

## 真机连接检查

如果真机连不上，先用手机浏览器访问：

```text
http://电脑IP:端口/app.html
```

浏览器也打不开时，优先检查：

- 手机和电脑是否在同一个 Wi-Fi。
- Windows 防火墙是否允许 Node.js。
- `CHAT_BASE_URL` 的 IP 和端口是否正确。
- 公司或校园网络是否禁止设备互访。

## 后续要补齐的原生能力

下面这些功能后端已经有，Android 端下一步继续原生化：

- 图片缩略图预览和大图查看。
- 删除好友、拉黑。
- 群成员邀请、群公告、退出群。
- 评论回复 UI、动态删除确认。
- 搜索聊天记录、搜索群聊、搜索朋友圈。
- 消息免打扰、置顶、清理会话。
- 管理员移动端入口或仅保留网页版后台。
