# 摇光 Web 消息协议

仅用于同源嵌入的 DSH Web。双方使用 `postMessage(message, location.origin)`，校验 `event.origin` 和 `event.source`。插件从直接父页面接收，父页面只从本次登录的 DSH iframe 接收。消息不得携带密钥、登录令牌或凭据。成员列表、授权和模型投递以摇光服务端为准。

## 首次加载与刷新

插件启动或热重载后发送 `yg-plugin-ready`。父页面应重发列表和当前会话，之后在成员、权限、消息、路由或目标变化时刷新。以下均为虚构数据。

```json
{
  "type": "yg-inbox",
  "enabled": true,
  "share": false,
  "models": false,
  "active": "demo",
  "rooms": [
    {
      "id": "demo",
      "native": null,
      "title": "方案评审",
      "updatedAt": "2026-12-17T00:00:00Z",
      "revision": 3,
      "owned": false
    }
  ]
}
```

- `enabled` 表示允许查看共享会话。`share` 表示有权分享自己的私人会话。`models` 表示打开模型网关。没有活动共享会话时省略 `active`。
- `rooms` 是按更新时间降序排列的完整可见列表。ID 唯一。`revision` 为非负安全整数。`updatedAt` 是 ISO 时间。只有发起人收到自己的 `native` 会话 ID。撤权要立即移除该记录，账号失效传 `enabled: false` 和空列表。
- 插件发送 `yg-room` 和 `id` 请求切换。回到私人会话发送 `yg-panel-native`，模型设置发送 `yg-panel-models`，全局搜索发送 `yg-search`。

## 活动会话

```json
{
  "type": "yg-thread",
  "id": "demo",
  "revision": 3,
  "thread": {
    "self": "u2",
    "creator": "u1",
    "names": { "u1": "甲", "u2": "乙" },
    "members": 2,
    "agents": 1,
    "linked": true,
    "available": ["u1"],
    "targets": ["u1"],
    "transcript": [
      { "role": "user", "text": "测试问题" },
      { "role": "assistant", "text": "测试回答" }
    ],
    "messages": [],
    "more": false,
    "loading": false
  }
}
```

列表和对话按 `id`、`revision` 绑定。仅向当前可见会话传入已确认的历史与按时间正序排列的完整已加载消息。拒绝过期投影。错误时发送同一标识、版本和 `error: true`，省略 `thread`。

| 字段 | 内容 |
| --- | --- |
| `messages[]` | `id, sender, body, createdAt, replies` |
| `replies[]` | `agent, state, answer, error, updatedAt, attempt`，状态为 `queued`、`running`、`done` 或 `failed` |
| `available`、`targets` | 当前获授权的 Agent 所有者 ID 数组和用户选择的子集。重新加载草稿时不可扩大投递范围 |

## 操作

- `yg-create`、`yg-profile`、`yg-manage`、`yg-share` 由父页面打开新建、个人授权、管理或分享弹窗。管理使用房间 `id`，分享使用 `sessionId` 和 `title`。父页面验证权限和所有权。
- 用户明确请求预览后，父页面发送 `yg-read-history` 与私人会话 `sessionId`、随机 `requestId`。插件只向父页面返回匹配的 `yg-history`，包含 `transcript` 或 `error`。最多 4096 条、2 MiB 序列化文字。需另行确认才能入库。撤权、切换预览或卸载使旧请求失效。
- `yg-info`、`yg-targets`、`yg-older`、`yg-reload` 分别请求详情、选择接收者、加载历史或刷新，携带 `id`、`revision`。
- `yg-prompt` 携带 `id, revision, requestId, nonce, text, targets`。父页面校验当前会话、目标和 1 至 6000 字符的文字，后端检查成员和 Agent 授权，并按 nonce 去重。父页面发送 `yg-receipt`，携带 `id, requestId` 和已保存消息的 `message` ID 或 `error`，随后更新会话。20 秒未收到确认时，同内容同目标重试复用 nonce。
- 原发送者可对仍获授权的失败目标提交 `yg-retry`，包含 `id, revision, message, agent, attempt`。父页面和服务端按当前状态重新验证。

## 披露入口

DSH Web 的原生侧边栏面板为 `yg-disclosures`，会话行的 `披露对话` 只接受原生 `session-<uuid>`。面板按同源路径 `/dsh-registry/` 嵌入，显式选中的会话引用放在 URL 片段中，面板加载后清除片段。目录入口不带任何会话引用。预览和本地发布走签名转发的 `local/command`，不通过共享会话房间消息转发。注册站侧的对话映射使用新随机标识。参见[注册站接口与部署](registry/README.md)。
