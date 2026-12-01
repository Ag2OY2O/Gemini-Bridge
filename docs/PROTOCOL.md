# Gemini Bridge 通用开源版前后端协议与插件契约（v1）

本文件定义 **Gemini Bridge 开源通用版** 的浏览器扩展（`extension/`）与本机服务/原生宿主（`backend/`、`plugins/`）之间的唯一契约。

---

## 1. 统一身份与安全边界

- **产品名称**：`Gemini Bridge`
- **Native Messaging Host 名称**：`com.geminibridge.host`
- **Firefox 扩展 ID**：`gemini-bridge@geminibridge.local`
- **网页作用域**：仅限 `https://gemini.google.com/*`（`all_frames: false`），绝不申请 `<all_urls>`。
- **本机控制面**：所有权限修改与审批决议均**仅通过本机 Native Messaging** 到达 `native_host.py`，绝不暴露公网 HTTP 控制接口。
- **默认监听**：本机 MCP 服务仅监听 `127.0.0.1`（默认端口 `47645`，可通过 `GEMINI_BRIDGE_PORT` 覆盖）；公网 HTTPS 访问通过用户显式启动的隧道（如 Cloudflare Quick Tunnel）或自带反向代理接入。
- **零私有残留**：仓库内严禁包含个人 IP、域名、路径、密钥、凭证，以及任何私有部署的历史旧名。

---

## 2. Native Messaging v1 协议（Firefox + Chromium 通用）

扩展侧通过 `browser.runtime.sendNativeMessage("com.geminibridge.host", req)`（Firefox）或 `chrome.runtime.sendNativeMessage("com.geminibridge.host", req)`（Chrome / Edge / Brave）调用本机宿主。

- 请求信封：`{ "v": 1, "op": "<op>", ...fields }`
- 成功响应：`{ "v": 1, "ok": true, "data": ... }`
- 错误响应：`{ "v": 1, "ok": false, "error": { "code": "<string>", "message": "<string>" } }`

### 2.1 `dashboard.get`
请求：`{ "v": 1, "op": "dashboard.get" }`

响应 `data`：
```json
{
  "service": {
    "state": "ready",
    "version": "0.1.0",
    "port": 47645,
    "origin": "https://example.trycloudflare.com"
  },
  "projects": [
    {
      "id": "my-project",
      "path": "/path/to/my-project",
      "tasks": ["test", "lint"],
      "isDefault": true
    }
  ],
  "registry": "ready",
  "enforcement": "active",
  "mode": "local",
  "plugins": [
    {
      "id": "godot",
      "name": "Godot 试玩与诊断",
      "description": "在隔离窗口启动游戏、截屏、录动图与场景诊断",
      "permissionKey": "godot",
      "risk": "normal"
    }
  ],
  "connections": [
    { "id": "conn_xxx", "label": "Gemini · 78b697bb" }
  ],
  "policies": [
    {
      "projectId": "my-project",
      "revision": 1,
      "policy": {
        "connectionId": "conn_xxx",
        "read": "allow",
        "write": "ask",
        "delete": "ask",
        "push": "deny",
        "power": "deny",
        "tasks": { "test": "allow", "lint": "ask" },
        "plugins": { "godot": "ask" }
      }
    }
  ],
  "pendingCount": 0,
  "activeCalls": [],
  "lastToolCall": null
}
```

> 说明：
> - 核心未安装任何插件时，`plugins` 为空数组 `[]`，每条策略的 `policy.plugins` 为 `{}`；前端自动不显示任何 Godot 或其他插件专属开关。
> - `service.origin`、`service.version`、`service.port` 为可选信息字段，未启动或离线时可省略或为 `null`。

- `activeCalls` 为正在执行的 MCP 工具，按开始时间从新到旧。每项为 `{id,action,projectId,startedAt}`。
- `lastToolCall` 为最近结束的 MCP 工具调用，形如 `{id,action,projectId,status,createdAt}`，`createdAt` 为结束时间。一次调用从执行中转为最近调用时沿用同一个 ID。等待审批、未执行的拒绝、审批状态查询与撤销、控制台保存权限均不计为工具执行。离线时是 `[]` 和 `null`；旧宿主可能省略字段。

### 2.2 `policy.save`
请求：
```json
{
  "v": 1,
  "op": "policy.save",
  "projectId": "my-project",
  "revision": 1,
  "policy": {
    "connectionId": "conn_xxx",
    "read": "allow",
    "write": "ask",
    "delete": "ask",
    "push": "deny",
    "power": "deny",
    "tasks": { "test": "allow", "lint": "ask" },
    "plugins": { "godot": "ask" }
  }
}
```
- 所有权限值严格为 `"allow" | "ask" | "deny"`。
- `tasks` 仅允许包含该项目已登记的任务名；`plugins` 仅允许包含当前已加载插件声明的 `permissionKey`。
- 版本不匹配时返回 `error.code === "revision_conflict"`。
- 响应 `data`：`{ "projectId", "revision", "policy" }`。

### 2.3 `approvals.list`
请求：`{ "v": 1, "op": "approvals.list" }`（可选 `"cursor"` 分页）

响应 `data`：
```json
{
  "items": [
    {
      "id": "apr_xxx",
      "connectionId": "conn_xxx",
      "source": "Gemini · 78b697bb",
      "action": "apply_patch",
      "actionLabel": "局部修改文件（补丁）",
      "risk": "normal",
      "projectId": "my-project",
      "targets": ["/path/to/file.py"],
      "diff": "--- a/file.py\n+++ b/file.py\n...",
      "impact": "修改 1 个文件（+2 / -1 行）",
      "createdAt": "2026-12-01T00:00:00Z",
      "expiresAt": "2026-12-01T00:05:00Z",
      "status": "pending"
    }
  ],
  "nextCursor": null
}
```
- `actionLabel` 与 `risk`（`"normal" | "high"`）为可选字段，缺省时前端按 `action` 自动映射。

### 2.4 `approvals.decide`
请求：`{ "v": 1, "op": "approvals.decide", "id": "apr_xxx", "decision": "allow_once" | "allow_all" | "deny" | "cancel" }`
- `allow_all` 在同一 SQLite 事务内批准当前请求并把对应的权限键（含插件权限键或单个任务名）设为 `allow`，同时使同版本其他旧待审请求变为 `stale`；高危权限仍独立隔离。
- 常见错误码：`already_decided`、`revision_conflict`、`approval_refresh_required`。

### 2.5 `activity.list`
请求：`{ "v": 1, "op": "activity.list", "cursor": null }`

响应 `data`：`{ "items": [...], "nextCursor": "<string|null>" }`

---

## 3. 后端可选插件扩展点（Godot 解耦规范）

核心包 `gemini-bridge` **不依赖、也不内置** 特定领域（如 Godot 等）的扩展代码。插件通过 Python entry point 组 `gemini_bridge.plugins`（或显式 `--plugin` / 配置文件启用列表）注册：

1. 每个插件暴露注册对象，声明：
   - 元数据：`id`、`name`、`description`、`permission_key`、`risk`（`"normal" | "high"`）；
   - 工具注册回调 `register_tools(ctx)`：向 MCP 注册工具并声明每个工具对应的权限键与作用域解析器；
   - 可选票据/额外允许目录钩子（例如 Godot 插件的临时截图下载目录）与定期清理回调。
2. 卸载或未启用 Godot 插件时：
   - 核心服务正常启动、MCP 工具列表不含 Godot 工具、`dashboard.get` 的 `plugins` 不含 Godot、核心测试全部通过。
3. 启用 `plugins/godot` 插件时：
   - `dashboard.get` 自动上报 `godot` 插件分组，前端「更多设置」自动渲染 `Godot 试玩与诊断` 三态开关，权限策略写入 `policy.plugins.godot` 并走同一套审批引擎。

---

## 4. 仓库模块与协作分工

- **后端、可选插件与安装脚本（GPT 6.2 Sol）**：`backend/**`、`plugins/**`、`scripts/**`
- **双端浏览器扩展、交互设计与开源文档（Gemini 4 Neon）**：`extension/**`、`README.md`、`docs/PROTOCOL.md`
- **安全审计、架构优化与独立复测（GPT 6.2 Astra）**：权限边界审查、端到端回归与性能复测
