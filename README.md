# DSH A2A 注册站与摇光插件

这个仓库同时发布 DSH Web 插件和独立注册站。源码公开，部署后的组织、账号、披露及分支仍需要登录和逐项授权。支持 DeepSeek Harness Web 0.3.0-rc.2。

- [注册站与本地同步代理](registry/README.md) 使用 React、TypeScript、Vite 和 Bun。文档包含开发、构建、自托管、独立设备接入和测试说明。
- [设计取舍与验收矩阵](registry/DESIGN.md) 说明历史范围、离线、权限、分支、附件、撤回和限制。
- [插件与宿主协议](PROTOCOL.md) 描述既有的原生共享会话。

在 DSH 私人会话行选择「披露对话」。首次使用时确认绑定，创建或加入组织，检查历史，选择对象、能力和到期时间。收到授权后，在「DSH 注册站 → 披露对话」查看已同步的历史，选择「交给我的 DSH」或「询问来源 DSH」。分支有独立消息流。工具与源文件不随对话授权转移。

## 原生共享会话

在 DeepSeek Harness Web 的工作区树里增加「共享会话」文件夹。点开会话沿用原生聊天记录、输入框、草稿和键盘操作。私人会话行的分享按钮打开摇光的成员与 Agent 管理弹窗。

| 项目 | 支持范围 |
| --- | --- |
| 运行环境 | DSH Web `0.3.0-rc.2`，React 由宿主提供 |
| 共享对话 | 一人或多人向一个或多个获授权 Agent 发文字，支持定向选择、历史分页、投递状态与重试 |
| 历史 | 主动预览并确认的用户和助手问答文字。排除附件、工具记录、推理、系统消息和摘要替换事件 |
| 模型网关 | 打开原生模型设置。企业环境另行加载可选的加密凭据适配器 |

## 安装和边界

本仓库公开维护插件与注册站服务源码。站点和个人对话仍然需要鉴权。摇光工作台负责登录、成员和 Agent 授权、历史确认、消息投递、PostgreSQL 存储和实时通知。插件运行在同源 DSH iframe 中，依赖下文的宿主协议。单独打开 DSH 不会获得摇光里的共享会话或账号权限。

用 Node.js 24 测试并打包插件，无需安装构建依赖。安装包仅包含插件。插件使用 `vX.Y.Z` 标签，注册站从 `registry-v1.1.0` 开始独立发布。注册站升级可保留当前宿主的插件和 React 版本。

```sh
bun run test
npm pack --ignore-scripts
```

在隔离的 DSH Web 项目里将生成的压缩包安装到 DSH 可以解析的 `node_modules`，再使用 [Web 配置示例](examples/web.patch.yml)。以下命令假定项目已经装有匹配版本的 DSH。

```sh
npm install --offline --ignore-scripts --no-audit --no-fund --no-save ./dsh-plugin-yaoguang-team-1.5.0.tgz
dsh web --patch ./node_modules/dsh-plugin-yaoguang-team/examples/web.patch.yml --no-open
```

生产环境由工作台校验版本和哈希后挂载四个运行文件。无需在用户容器里克隆仓库、保存 GitHub 令牌或执行安装脚本。禁止把主密钥、个人配置、登录信息、对话或私有工作目录放进插件包。

### 可选的加密凭据入口

默认入口 `index.js` 无需访问凭据。仅在摇光受管容器中，由宿主配置加载 `dsh-plugin-yaoguang-team/credentials`，依赖 `/app/node_modules/@deepseek-ai` 和预加载的 `/web/vault-boot.mjs`。密钥派生、密文持久化和启动检查由宿主负责。普通 DSH 用户仅加载 Web 示例，保留其现有凭据配置。

## 与宿主对接

插件只接受同源直接父窗口的消息。父页面也须检查消息来源和 iframe 的 `contentWindow`。服务端对每次读写单独校验权限。详细字段见 [消息协议](PROTOCOL.md)。

1. 插件发送 `yg-plugin-ready`，父页面回传 `yg-inbox`。仅投影获授权的会话标题。
2. 用户选择会话时插件发送 `yg-room`。父页面更新路由，返回活动会话 ID 以及匹配权限版本的 `yg-thread`。共享记录只在内存中展示。
3. 原生输入框经 `yg-prompt` 提交。服务端确认后回传 `yg-receipt`，再刷新消息。移除授权时清理对应会话、草稿、待确认请求和界面入口。
4. 旧的摇光页面缺少修订号或时间戳时，插件暂停共享显示，提示保存草稿并刷新。请配套升级宿主，避免长期混用。

## 发布与验证

- 修改源码和测试，运行 `npm test`，检查 `npm pack --dry-run`。更新清单版本，推送公开仓库的提交和对应 `vX.Y.Z` 标签。发布 GitHub Release 并附上包和 SHA-256。包标记为 `private`，不发往 npm 注册表。
- 工作台同步该标签，校验部署快照后再发布。升级前在隔离环境分别验证新旧页面、桌面和手机、双账号授权与撤权。回滚时配套恢复工作台和插件，不变更任何用户卷。
- 当前实现借用 DSH 的 `ClientSession.remote`、`doOpen`、`installWindow` 和工作区视图接口。升级 DSH 前应复测原生树、会话切换、草稿、权限变化与热加载。此版本不承诺其他 DSH 版本兼容。
