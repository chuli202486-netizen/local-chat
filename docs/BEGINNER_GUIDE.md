# 新手启动指南

## 第一步：先跑后端和后台

1. 用 VSCode 打开项目文件夹 `F:\chat`。
2. 打开终端。
3. 执行：

```bash
npm install
npm run dev
```

4. 浏览器打开：

```text
http://localhost:3000/admin
```

5. 使用默认管理员登录：

```text
账号：admin
密码：Admin123456
```

## 第二步：用接口测试普通用户

你可以先用 Postman、Apifox 或 VSCode 插件测试接口。先调用注册接口：

```http
POST http://localhost:3000/api/auth/register
Content-Type: application/json

{
  "username": "user1",
  "password": "123456",
  "nickname": "用户1"
}
```

返回里面会有 `token`。后续接口都要带：

```text
Authorization: Bearer 你的token
```

## 第三步：再做 Android App

Android App 推荐按这个顺序做：

1. 登录页、注册页。
2. 保存 token。
3. 个人资料页。
4. 用户搜索和添加好友。
5. 好友列表。
6. 单聊页面。
7. 群聊页面。
8. 朋友圈页面。
9. 设置页。

## 第四步：Android 常用库建议

如果你用原生 Android + Kotlin：

- 网络请求：Retrofit + OkHttp。
- 图片加载：Coil。
- 实时聊天：socket.io-client Java。
- 本地缓存：Room 或 DataStore。
- 页面架构：MVVM + ViewModel。

## 第五步：本地地址

Android 模拟器访问电脑本机：

```text
http://10.0.2.2:3000
```

真机访问电脑：

```text
http://电脑局域网IP:3000
```
