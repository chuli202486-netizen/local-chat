# 聊天系统公网部署说明

这份文档适合第一次部署的新手。当前项目是 Node.js + Express + Socket.IO，网页端和管理员后台都由同一个后端服务托管。

## 1. 免费服务器推荐

推荐先用 Render 的免费 Web Service 部署：

- 支持 Node.js 后端。
- 支持 WebSocket，适合实时聊天。
- 自带 HTTPS 公网地址，例如 `https://local-chat.onrender.com`。
- 免费服务适合学习和演示，长时间没人访问会休眠，首次打开可能需要等待几十秒。

不建议一开始用 Vercel 或 Netlify 部署这个后端，因为当前系统不是纯静态网页，也不是普通 Serverless API，而是一个需要长期运行的 Express + Socket.IO 实时聊天服务。

## 2. 当前项目的部署限制

当前系统的数据保存在本地 JSON 文件里，上传图片保存在 `public/uploads/`。

这对本地开发很方便，但免费云服务器通常没有稳定的永久磁盘。也就是说：

- 重新部署后，运行时新增的用户、消息、动态可能丢失。
- 重新部署后，用户上传的新图片可能丢失。
- 适合公网演示和测试，不适合直接作为正式生产系统。

后续如果要正式上线，建议升级为：

- 数据库：PostgreSQL、MySQL、MongoDB、Supabase 或 Neon。
- 图片存储：Cloudinary、S3、Cloudflare R2 或七牛云。

## 3. 部署前准备

先确认本地可以正常启动：

```bash
npm install
npm start
```

浏览器打开：

```text
http://localhost:3000/app.html
http://localhost:3000/admin/
```

如果本地没有问题，再继续部署。

## 4. 上传项目到 GitHub

Render 最简单的方式是从 GitHub 拉取代码部署。

如果这个文件夹还不是 Git 仓库，在项目根目录执行：

```bash
git init
git add .
git commit -m "Initial chat system"
```

然后去 GitHub 新建一个仓库，例如：

```text
local-chat
```

按照 GitHub 页面提示，把本地项目推送上去。命令大概是：

```bash
git remote add origin https://github.com/你的用户名/local-chat.git
git branch -M main
git push -u origin main
```

注意：`.gitignore` 已经忽略了 `node_modules/`、本地数据文件、上传图片和 `.env`，这些不需要上传。

## 5. 在 Render 创建服务

打开 Render 官网并登录账号：

```text
https://render.com
```

创建方式一：使用 Blueprint

1. 点击 New。
2. 选择 Blueprint。
3. 连接刚才的 GitHub 仓库。
4. Render 会读取项目根目录的 `render.yaml`。
5. 确认服务名、配置和免费套餐。
6. 点击 Apply 或 Deploy。

创建方式二：手动创建 Web Service

1. 点击 New。
2. 选择 Web Service。
3. 连接 GitHub 仓库。
4. Runtime 选择 Node。
5. Build Command 填：

```bash
npm install
```

6. Start Command 填：

```bash
npm start
```

7. Environment Variables 添加：

```text
JWT_SECRET=随便生成一段很长的随机字符串
NODE_VERSION=20
```

8. 选择 Free 计划并部署。

## 6. 部署成功后的访问地址

部署完成后，Render 会给你一个公网地址，例如：

```text
https://local-chat.onrender.com
```

普通用户网页端：

```text
https://local-chat.onrender.com/app.html
```

管理员后台：

```text
https://local-chat.onrender.com/admin/
```

如果打开比较慢，通常是免费服务正在从休眠中启动，等待一会儿再刷新即可。

## 7. 手机 App 连接公网服务器

部署成功后，需要把 Android 端的后端地址从本地模拟器地址改成公网地址。

打开：

```text
android-client/app/build.gradle
```

找到：

```gradle
buildConfigField "String", "CHAT_BASE_URL", "\"http://10.0.2.2:3002\""
```

改成你的 Render 地址，例如：

```gradle
buildConfigField "String", "CHAT_BASE_URL", "\"https://local-chat.onrender.com\""
```

然后在 Android Studio 里重新运行 App，或者重新打包 APK。

## 8. 上线后测试清单

建议按这个顺序测试：

1. 打开公网网页端，注册普通用户。
2. 打开管理员后台，确认能登录。
3. 用两个账号互相添加好友。
4. 发送文字消息。
5. 发送图片消息。
6. 创建群聊并发送群消息。
7. 发布动态、点赞、评论、回复评论。
8. 管理员查看用户、消息、动态、群聊和统计。
9. 手机 App 改成公网地址后，测试登录、聊天、动态和图片预览。

## 9. 常见问题

### 页面打不开

先等 30 秒左右再刷新。Render 免费服务休眠后，首次访问会慢一些。

### 手机 App 连不上

检查 `CHAT_BASE_URL` 是否是 `https://` 开头的公网地址，不要再用 `localhost` 或 `10.0.2.2`。

### 上传图片一段时间后没了

这是当前本地文件存储方案的限制。免费云服务重新部署后，上传文件可能丢失。正式上线前需要接入对象存储。

### 用户和聊天记录丢失

这是当前 JSON 本地数据方案的限制。正式上线前需要接入云数据库。

## 10. 后续正式版建议

公网演示跑通后，下一阶段建议优先做三件事：

1. 把 JSON 数据迁移到云数据库。
2. 把上传图片迁移到云存储。
3. 给管理员账号、JWT、跨域和备份做生产级安全配置。
