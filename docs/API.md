# 接口速查

所有需要登录的接口都要带请求头：

```text
Authorization: Bearer 登录后返回的 token
```

## 账号

- `POST /api/auth/register` 注册
- `POST /api/auth/login` 登录
- `POST /api/auth/logout` 退出
- `GET /api/me` 获取当前用户
- `PATCH /api/me` 修改资料
- `POST /api/me/password` 修改密码

## 好友

- `GET /api/users/search?q=关键词` 搜索用户
- `GET /api/friends` 好友列表
- `POST /api/friends/requests` 发送好友申请
- `GET /api/friends/requests` 好友申请列表
- `POST /api/friends/requests/:id/accept` 通过申请
- `POST /api/friends/requests/:id/reject` 拒绝申请
- `DELETE /api/friends/:id` 删除好友
- `POST /api/blocks/:id` 拉黑用户

## 聊天

- `GET /api/messages/direct/:friendId` 单聊记录
- `POST /api/messages/direct` 发送单聊
- `POST /api/messages/read` 标记已读
- `POST /api/uploads` 上传图片

## 群聊

- `GET /api/groups` 我的群聊
- `POST /api/groups` 创建群聊
- `PATCH /api/groups/:id` 修改群名称或公告
- `POST /api/groups/:id/members` 邀请成员
- `DELETE /api/groups/:id/members/me` 退出群
- `GET /api/groups/:id/messages` 群聊记录
- `POST /api/groups/:id/messages` 发送群消息

## 动态

- `GET /api/moments` 查看好友动态
- `POST /api/moments` 发布动态
- `POST /api/moments/:id/like` 点赞或取消
- `POST /api/moments/:id/comments` 评论
- `DELETE /api/moments/:id` 删除动态

## 通知和搜索

- `GET /api/notifications` 通知列表
- `POST /api/notifications/read` 全部已读
- `GET /api/search?q=关键词` 全局搜索

## 管理员

- `GET /api/admin/stats` 数据统计
- `GET /api/admin/users` 用户管理
- `PATCH /api/admin/users/:id` 封禁、禁言、改角色
- `GET /api/admin/messages` 查看聊天记录
- `DELETE /api/admin/messages/:id` 删除违规消息
- `GET /api/admin/moments` 管理动态
- `GET /api/admin/groups` 管理群聊
- `DELETE /api/admin/groups/:id` 删除群聊
- `PATCH /api/admin/settings` 系统设置
- `POST /api/admin/backup` 数据备份
