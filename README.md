# 本地聊天项目

这是一个先做网页版、后续再接 Android App 的本地聊天软件原型。

## 已包含功能

- 普通用户：注册、登录、退出、修改密码、头像昵称、资料、隐私设置、消息免打扰。
- 好友联系人：搜索用户、添加好友、好友申请、好友列表、删除好友、拉黑。
- 单聊：文字、图片、表情、聊天记录、未读数、已读标记。
- 群聊：创建群、邀请好友、退出群、群公告、群聊消息。
- 通知：新消息提示、系统通知、好友申请通知。
- 朋友圈动态：发布文字/图片动态、点赞、评论、删除。
- 用户状态：在线、离线、最后在线时间、个性签名。
- 搜索：搜索好友、聊天记录、群聊、动态。
- 管理员后台：统计、用户管理、封禁、禁言、查看/删除聊天记录、管理动态、管理群聊、系统设置、数据备份。

## 运行方式

先安装依赖：

```bash
npm install
```

启动项目：

```bash
npm run dev
```

浏览器打开：

- 普通用户网页：<http://localhost:3000/app.html>
- 管理员后台：<http://localhost:3000/admin/>

默认管理员账号：

```text
账号：admin
密码：admin123
```

## 项目结构

```text
server/src/index.js      后端接口和实时聊天服务
server/src/auth.js       登录验证和管理员权限
server/src/store.js      本地 JSON 数据库读写
public/app.html          普通用户网页版
public/app.js            普通用户网页交互
public/admin/index.html  管理员后台页面
public/admin/admin.js    管理员后台交互
public/styles.css        全站样式
server/data/db.json      本地数据文件，首次启动自动生成
public/uploads/          上传图片目录
```

## Android App 后续接入提示

后端地址本机是 `http://localhost:3000`。

Android 模拟器访问电脑本机服务时，通常要写：

```text
http://10.0.2.2:3000
```

真机访问时，需要让手机和电脑连同一个 Wi-Fi，然后把地址换成电脑局域网 IP，例如：

```text
http://192.168.1.8:3000
```
