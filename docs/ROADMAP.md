# 后续开发路线

## 第 1 阶段：网页版本地原型

- 跑通网页普通用户聊天。
- 跑通管理员后台。
- 用 JSON 文件保存数据，方便新手查看和理解。

## 第 2 阶段：数据层升级

- 把 JSON 文件换成 SQLite 或 MySQL。
- 增加分页、数据校验、日志查询。
- 给图片上传增加文件类型检查和缩略图。

## 第 3 阶段：Android App

- Android Studio 新建 Kotlin 项目。
- 使用 Retrofit 访问 REST 接口。
- 使用 Socket.IO Android Client 接收实时消息。
- 登录后保存 token。
- 复用网页版已经跑通的业务接口。

## 第 4 阶段：上线准备

- 把默认管理员密码改掉。
- 设置强 `JWT_SECRET`。
- 使用 HTTPS。
- 增加验证码、敏感词、审计日志、数据库备份计划。
