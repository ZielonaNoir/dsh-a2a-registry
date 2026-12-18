# DSH 披露注册站

[返回插件](../README.md) · [设计评估、范围和验收矩阵](DESIGN.md)

## 使用流程

1. 使用工作台账号登录。点击 DSH 原生侧栏中的「DSH 注册站」，创建组织或用一次性邀请码加入。组织所有者可在「组织与团队」维护成员角色、邀请和团队。
2. 打开「我的 DSH → 绑定 DSH」。本机绑定需要确认一次性码。只有需要此机执行分支推理时才开启问答，该操作可能使用实例模型额度。远程设备在自己的终端申请绑定码。
3. 在已保存的 DSH 私人会话行点击「披露对话」。先审阅文字、排除项、标题和附件，再选具体接收人、能力和有效期，最后确认。持续同步包含将来的新消息。建议对敏感项目使用独立会话。
4. 接收方在「披露对话」选择收到的记录。可在授权范围内阅读、下载允许的文本附件、交给自己的 DSH 或向来源 DSH 提问。分支保留独立上下文，后续更新需在分支内显式确认。没有访问权时可以从同组织的设备卡片发起访问申请。
5. 所有者在「我的披露 → 管理披露」查看授权和访问记录、增减权限、暂停、恢复或撤回。在「我的 DSH」可关闭权限申请、撤销实例或设备。只撤销一项授权时，接收者通过其他有效授权仍可能可以访问。

## 开发与构建

控制台使用 React 19、严格模式 TypeScript 和 Vite。Bun 1.3.4 管理依赖和脚本，服务、网关和同步代理使用 Node.js 24.11 或更新的 24.x。DSH Web 插件继续使用宿主的 React。两个组件独立版本化，注册站源码标签格式为 `registry-vX.Y.Z`。

在仓库根目录执行以下命令。开发环境需要 Docker。

```sh
cd registry
bun install --frozen-lockfile --ignore-scripts
bun run dev
```

打开终端输出的 `http://127.0.0.1:<端口>/dsh-registry/`。Vite 提供热更新，开发网关使用临时 PostgreSQL、虚构账号、合成记录和模拟模型。按 Ctrl+C 停止并回收临时数据库。登录、退出和修改密码由正式宿主负责。请勿向本地演示页面输入真实密码，也不要将开发服务器开放到外网。

- `bun run check` 执行类型检查。`bun run build` 先检查再生成 `web/dist/`。
- 部署时从同一提交复制 `web/dist/` 和服务代码。在单独的干净目录使用 `package.json` 和 `bun.lock` 执行 `bun install --production --frozen-lockfile --ignore-scripts`。生产节点只需要 Node.js、生产依赖和构建产物。禁止部署测试入口、开发服务器、用户数据和开发环境配置。
- 统一登录网关转发整个 `/dsh-registry/` 前缀，包括 `assets/`。服务启动时读取构建产物，升级后重启注册站。保留原有 `api/`、`local/` 和设备连接路由。

## 从空库测试

准备 Node.js、Bun、Docker 和 Chrome。请在仓库根目录执行。

```sh
bun run test
cd registry
bun install --frozen-lockfile --ignore-scripts
bun run test:isolated --browser
```

`test:isolated` 构建控制台并创建临时 PostgreSQL 17，绑定随机回环端口并使用临时凭据。它以数据库管理员身份连续执行两次迁移，以不拥有表的普通角色执行测试，再在可回滚事务中核验清理和审计。还会使用临时证书和本机 TLS 代理，从另一个进程经 WSS 验证独立设备的绑定、预览、断线重启、增量同步和撤回。正常结束时停止并回收测试容器。

`--browser` 在生产构建上验证组织管理、权限变更、两种分支和撤回，同时单独验证 Vite 开发入口。浏览器使用虚构账号、合成日志和模拟模型，无需生产密钥。只跑后端测试时可省略 `--browser`。使用 Playwright 自带 Chromium 时，先执行 `bunx playwright install chromium` 并设置 `CHROME_CHANNEL=bundled`。设置 `DSH_SCREENSHOTS` 可指定测试截图目录。

`bun run test` 在 registry 目录默认仅运行无需数据库的协议测试。手动运行集成套件需先构建并设置 `PGHOST=127.0.0.1`、`PGPORT`、`PGDATABASE=registry_test`、`PGUSER=dshreg`、`PGPASSWORD`、`DSH_TEST_DB=registry_test`。测试会模拟整个账号目录，禁止指向非测试数据库。

Windows 下可以用 `bun run test:isolated --browser --native` 额外检查原生 DSH 私人会话行、历史预览和确认前不发布。需预设测试用 DSH Web 0.3.0-rc.2 和 node-win-x64 安装目录 `DSH_FIXTURE`、模拟 DSH v4 日志 `SYNTHETIC_ARCHIVE` 及宿主反向代理测试适配器 `TEST_PROXY`。请勿传入真实用户目录。

## 部署接口

生产部署需要自己的统一登录、受限的本机日志读取服务和无工具 DSH 运行器。此仓库不携带任何生产实例、账号、证书或基础设施密钥。`test/lab.mjs` 仅供本机测试，不能作为登录服务部署。

| 组件 | 入口 | 职责 |
| --- | --- | --- |
| `gateway.mjs` | 回环 18794 | 校验宿主会话和请求来源，签署短时转发断言。仅本地代理接收工作区编号。 |
| `server.mjs` | 回环 18792 | 注册、组织、权限、加密事件、分支、清理和在线路由。只接受网关签名的浏览器请求。 |
| `agent.mjs` | 回环 18796 | 托管的本地代理，校验签名后预览用户指定会话，经出站 WSS 注册、同步、接收任务。 |
| `device/read.py` | Unix 套接字 `/run/dsh-journal.sock` | 从标准输入接收单行 JSON。只读指定的 DSH v4 日志。 |
| 隔离运行器 | Unix 套接字 `/run/dsh-answer.sock` | 使用目标实例自己的模型凭据和临时工作区回答受限文字问题。 |
| `standalone.mjs` | 无监听端口 | 在另一台 DSH 设备本机绑定、预览和主动同步。 |

### 数据库与密钥

使用独立数据库。新建 Linux 账号和同名的 PostgreSQL 登录角色 `dshreg`，使用本地 peer 认证。下列示例在全新数据库服务器上用数据库管理员运行。

```sh
createuser --no-superuser --no-createdb --no-createrole dshreg
createdb dsh_registry
psql -X -d dsh_registry -v ON_ERROR_STOP=1 -c 'REVOKE ALL ON DATABASE dsh_registry FROM PUBLIC'
psql -X -d dsh_registry -v ON_ERROR_STOP=1 -c 'GRANT CONNECT ON DATABASE dsh_registry TO dshreg'
psql -X -d dsh_registry -v ON_ERROR_STOP=1 -f db/001.sql
```

迁移由数据库所有者执行。业务进程使用非表所有者 `dshreg`，连接 `/var/run/postgresql` 上的 `dsh_registry`。在分开的受保护目录下生成密钥，独立服务账号分别读取，禁止提交到 Git。下列变量均为文件路径。

| 变量 | 消费者 | 类型 |
| --- | --- | --- |
| `GATEWAY_KEY` | 可信登录网关 | 本机生成的 Ed25519 PEM 私钥 |
| `GATEWAY_PUBLIC` | 注册站、本机代理 | 上述公钥的 SPKI PEM |
| `REGISTRY_KEY` | 注册站 | 独立随机 32 字节原始密钥 |
| `SYNC_KEY` | 本机代理 | 另一把独立随机 32 字节原始密钥 |

密钥应使用最小读取权限。先做加密备份与恢复演练。丢失旧密钥会导致无法解密既有数据，不能直接用新文件覆盖。托管代理需设置 `SYNC_DIR` 为本地私有持久目录、`REGISTRY_WS` 为 `wss://<域名>/dsh-registry/v1/connect`。`PUBLIC_ORIGIN` 设置为浏览器精确的 HTTPS 源，包含非标准端口，末尾不带斜线。

### 登录与转发

- 由反向代理在同一 HTTPS 站点代理 `/dsh-registry/` 到网关。对 `v1/connect` 单独启用 WebSocket Upgrade，保留真实 Origin 和可信的客户端 IP，禁止转发浏览器凭据。不要对公众开放回环端口、内部账号状态接口、PostgreSQL 或本机套接字。对 API 禁用缓存、请求日志正文和 SSE 缓冲。只允许本站嵌入注册站。
- 网关默认通过仅回环可达的安全隧道 18793 和 18795 分别连接注册站和本机代理。同机部署可直接调用 `gateway({key,origin,catalog,central:18792,local:18796,access})`，用 `.web.listen(18794,'127.0.0.1')` 启动。`key` 是 Ed25519 KeyObject。`catalog` 默认指向本机 18584。
- 可信宿主须验证 Cookie，提供 `GET /auth/session` 返回 `{id, name, permissions}` 以及 `GET /check/workspace` 返回 `{key}`。用户 ID 是稳定的 UUID，工作区 key 是由宿主分配的唯一 64 位小写十六进制标识。`chat` 与 `workspace` 为使用条件，`share` 为额外的披露条件。修改密码和退出使用宿主的统一登录接口。
- `access` 为异步函数，返回所有当前有效用户的 `[{id,share}]`。默认实现用本机 `psql` 读取数据库 `yaoguang` 的只读视图 `dsh_gateway.access`，无需账号密码或个人资料。只返回已激活、可用且满足会话和工作区权限的账号。每 10 秒刷新，32 秒未能获得有效快照时拒绝新的业务访问和设备任务。
- 浏览器使用 `GET api/state`、`GET api/watch` 与 `POST api/command`。本机管理使用 `POST local/command`。POST 需要匹配的 Origin、`application/json`、`X-DSH-Registry: 1` 和有效登录态。浏览器无法直接提交网关签名或选择工作区。操作字段以 [命令模式](lib/commands.mjs)、[本地模式](agent.mjs) 和 [传输模式](lib/protocol.mjs) 为准。
- 运行账号分离，限制可读目录、内存、CPU 和出站网络。日志读取器只需对 `DSH_WORKSPACES/<workspace-key>/home/.dsh/sessions/<目录>/<会话>/session.v4.jsonl.zstd` 具备读取能力。该变量由服务管理器注入。通过串流 Unix socket 按连接启动 `python3 -I device/read.py`，将连接作为标准输入输出。只有本机代理可访问套接字。注册站服务不能访问这些目录和套接字。

### 隔离问答

[设备工作程序](device/worker.mjs) 允许目标设备按分支接收结构化问答。每次只发送一行 JSON，包含 `workspace`、`agent`、`room` 和 `messages`。`messages` 内只有一个用户文字块，包含标为不可信的授权历史和当前问题。运行器应直接执行固定版本的 DeepSeek Harness，禁用工具、MCP、文件访问、插件安装、脚本和命令，关闭遥测，使用空的临时工作区和限时网关凭据，限制网络到相应模型网关。返回一行 `{"answer":"…"}` 或 `{"error":"model_config"}` 等受限状态。禁止执行调用方给出的程序、路径或命令。无安全运行器时不要为实例开启问答。

## 独立设备

在设备本机安装依赖。设置 `REGISTRY_WS`，可选 `DSH_HOME` 和 `DSH_SYNC_DIR`。同步目录须仅当前用户可访问，不应置于项目目录或公开同步盘内。Windows 需自行设置 NTFS ACL。设备密钥和待发记录由本地密钥保护，文件权限是本地安全边界。

```sh
node standalone.mjs register "工作站"
node standalone.mjs status
node standalone.mjs preview 'session-<uuid>'
node standalone.mjs publish /path/to/local-draft.json
node standalone.mjs run
```

`register` 会输出一次性码并保持运行。登录注册站，在「我的 DSH」中确认绑定。一个本地同步目录只允许一个写进程。预览只在本机终端显示，勿把输出写入公共日志。要发布草稿，先停止当前前台同步进程，然后运行 `publish`，检查内容后键入 `PUBLISH`，随后会保持同步。重启用 `run`。只在确认进程已经退出后处理意外遗留的 `active.lock`。

草稿示例中的 ID、指纹和有效期必须按实际值替换。`revision` 来自本机预览，`excluded` 是要跳过的消息 key。`expires` 为未来一年内的 Unix 毫秒时间。接收人和组织 ID 请从登录后可见的组织目录确认。

```json
{
  "session": "session-<uuid>",
  "revision": "<preview revision>",
  "title": "配送路线复盘",
  "followTitle": false,
  "excluded": [],
  "files": [],
  "policy": {
    "org": "<organization uuid>",
    "targets": [{"kind": "member", "subject": "<member uuid>"}],
    "expires": 0,
    "caps": ["conversation.read", "branch.create"],
    "answer": false,
    "attachments": false
  }
}
```

外部设备默认只同步。仅在本机已部署受限运行器时才设置 `DSH_SAFE_RUNNER` 为固定可执行文件的绝对路径，并在绑定及后续启动中保持一致。它必须实现与托管问答相同的标准输入输出协议。注册站无权改变此路径。
