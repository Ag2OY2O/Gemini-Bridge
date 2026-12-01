# Gemini Bridge

> A bridge solution designed for Gemini that uses MCP to remotely access your PC's file system or execute scripts.

将本机 MCP 权限治理、逐次操作审批与活动审计，无痕融入 **Gemini 网页端** 的轻量开源控制台。

> 面向所有希望安全连接本机项目目录的 Gemini 网页用户：核心保持通用轻量（文件读写、补丁修改、多模态看图 `read_image`、搜索、回收站安全删除、Git、预设任务与可控命令行执行），领域工具（如本机 Web 预览与截图、Godot 游戏引擎试玩与诊断）以独立可选插件方式按需安装。
>
> **平台支持**：当前已完整支持 **Linux**（实机验证）并兼容 **macOS**；**Windows** 适配已在后续计划中。

---

## 核心特性

- **原生融入 Gemini 网页界面**：通过隔离的 Shadow DOM 提供轻盈灵动岛控制台与紧凑审批卡片，风格贴合 Gemini 深/浅色界面，不破坏网页原布局；首页/新对话自动停泊于页面顶部居中，进入对话后通过实时弹簧物理平滑落至输入框下方，不遮挡会话流与系统菜单。
- **逐次可控的本机安全边界**：
  - 所有权限策略变更与审批决定均**仅经由浏览器本机原生通信（Native Messaging）**执行，绝不暴露公网控制端口；
  - 审批卡片支持 **允许一次 / 允许全部 / 拒绝** 三直点决策，改动 Diff 默认收起、按需展开；
  - **内置可控命令行执行（`run_command` / `command_status` / `stop_command`）**：默认逐条弹窗审批，高亮显示命令与目录，中间分裂放行按钮可一键切换 **「允许同类（如 `npm`）」↔「允许所有命令」**（复合或高危命令自动禁用同类放行），支持超时转后台、日志追踪与中断清理整棵子进程树；
  - 高危操作（删除文件、Git 推送、电源控制）独立管控，待确认审批卡与 MCP 工具执行期间均带钴蓝（高危珊瑚红）旋转流光光晕实时反馈。
- **防误触的简洁权限模式**：
  - 每次打开权限设置默认仅显示摘要（**审批** / **自动放行（完全放开）** + 独立的「自动跳过网页自带确认卡」开关，跨标签页自动同步），细粒度三态控制收纳在默认折叠的「更多设置」中（已放行的同类命令前缀支持一键撤销）；
  - 若高危操作、命令行、预设任务或插件存在自定义例外，摘要区会显式标出（如 `自定义 · 删除自动放行`、`自定义 · npm 命令自动放行`），避免误判当前风险状态；
  - 开启网页云端小卡自动跳过或开启本机完全放开均需阅读精准风险提示并勾选确认。
- **一码双端浏览器扩展**：同一份前端源码零依赖构建出 **Firefox** 与 **Chrome / Edge / Brave** 双端 MV3 扩展包（附备用侧栏），权限最小化（仅限 `https://gemini.google.com/*`、`nativeMessaging` 与扩展私有 `storage`），**零遥测、零数据收集**。
- **插件化架构（通用核心 + 可选扩展）**：未安装领域插件时核心保持极简通用；安装如 `plugins/web`（本机无头 Chromium 网页截图与报错诊断）或 `plugins/godot` 等可选插件后，后端自动上报插件权限分组，前端「更多设置」动态呈现对应开关。

---

## 仓库结构

```text
.
├── extension/          # 一码双端浏览器扩展源码与零依赖构建器
│   ├── src/            # 扩展源码与本地交互预览页（preview.html）
│   ├── manifest.firefox.json
│   ├── manifest.chromium.json
│   └── build.mjs       # 构建 dist/firefox/、dist/chromium/ 及 zip 发布包
├── backend/            # 通用本机 MCP 服务、权限审批引擎、命令行运行器、CLI 与跨浏览器 Native Host
├── plugins/
│   ├── web/            # 可选插件包：本机回环 Web 预览、交互、截图与报错诊断（按需安装）
│   └── godot/          # 可选插件包：Godot 试玩、录屏与运行时诊断（按需安装）
├── scripts/            # Linux / macOS 一键安装脚本
└── docs/
    └── PROTOCOL.md     # 前后端 Native Messaging v1 与插件扩展契约
```

---

## 3 分钟快速上手

### 0. 获取源码

```bash
git clone https://github.com/Sword-New-New/Gemini-Bridge.git
cd Gemini-Bridge
```

### 1. 构建并安装浏览器扩展

```bash
node extension/build.mjs
```

构建产物会生成在 `dist/` 目录：

- **Chrome / Edge / Brave**：
  1. 打开 `chrome://extensions`（或 `edge://extensions`），开启右上角「开发者模式」；
  2. 点击「加载已解压的扩展程序」，选择 `dist/chromium/`；
  3. 记下扩展卡片上的 **扩展 ID**，下一步注册本机通信时会用到。
- **Firefox**：
  - 开发体验：运行 `web-ext run --source-dir dist/firefox --start-url https://gemini.google.com/app`；
  - 日常永久安装：通过 Mozilla AMO 免费开发者账号执行 `web-ext sign --channel=unlisted --source-dir dist/firefox` 获取自用 `.xpi` 签名包后拖入 Firefox 安装。

### 2. 安装本机服务并注册浏览器

```bash
# Firefox（或通用安装）
bash scripts/install.sh

# 若使用 Chrome / Edge / Brave，传入扩展详情页显示的扩展 ID（可重复传入多个）：
bash scripts/install.sh --chrome-id <你的扩展ID>

# 如需顺带安装可选的本机 Web 预览与截图插件，追加 --web：
bash scripts/install.sh --web

# 如需顺带安装可选的 Godot 游戏引擎插件，追加 --godot（可与 --web 组合使用）：
bash scripts/install.sh --godot
```

### 3. 添加项目并接入 Gemini 网页

```bash
# 登记允许 Gemini 访问的项目目录（可选 --tasks-file 配置预设任务）
gemini-bridge add /path/to/your-project

# 一键同时启动本机服务与免费 Cloudflare HTTPS 隧道（需本机安装 cloudflared）
gemini-bridge tunnel
```

将终端打印的 `/mcp` HTTPS 地址填入 Gemini 网页端的 MCP 连接配置，首次配对时按提示在终端执行一次 `gemini-bridge approve <配对码>` 完成本机确认；刷新 Gemini 页面后浮岛控制条自动亮绿灯即可使用。

> 如你有自己的 HTTPS 反向代理或仅需纯回环监听，可改用 `gemini-bridge serve --origin https://your-domain.example`；更多命令行与回归测试说明详见 [backend/README.md](backend/README.md)。

---

## 本地无后端预览（开发与设计验收）

无需安装本机服务即可在普通浏览器中体验全部界面状态（含无插件通用核心、已装 Godot 插件、首次未安装引导、高危审批、保存冲突等场景）：

```bash
python3 -m http.server 18765 --bind 127.0.0.1 --directory extension/src
# 浏览器打开 http://127.0.0.1:18765/preview.html
```

---

## 可选插件（Web 预览 / Godot 扩展）

核心不包含任何浏览器引擎或游戏引擎依赖，可按需通过安装脚本组合启用：

- **Web 预览与截图（`plugins/web`）**：运行 `bash scripts/install.sh --web`，提供 `web_screenshot` / `web_open` / `web_interact` / `web_close`。底层使用独立沙盒无头 Chromium，严格限定同源本机回环地址（拦截跨端口、外网与 `file://` 跳转），一次返回高清 WebP 截图与 Console/页面/网络报错；详见 [plugins/web/README.md](plugins/web/README.md)。
- **Godot 试玩与诊断（`plugins/godot`）**：运行 `bash scripts/install.sh --godot`，支持在隔离窗口中试玩、截屏、录动图与只读场景诊断；详见 [plugins/godot/README.md](plugins/godot/README.md)。

安装并重启 `gemini-bridge serve` / `tunnel` 后，权限设置的「更多设置」中会自动出现对应插件的三态开关。

---

## 协议与安全

- 前后端 Native Messaging v1 协议与插件扩展点详见 [docs/PROTOCOL.md](docs/PROTOCOL.md)。
- 开源协议：[MIT License](LICENSE)。

## 协作开发

本项目由多模型协同开发与交叉复测完成：

- **Gemini 4 Neon**：双端浏览器扩展、页内灵动岛与审批交互设计、文档编写
- **GPT 6.2 Sol**：本机 MCP 后端、权限审批引擎、跨浏览器 Native Host 与可选插件
- **GPT 6.2 Astra**：安全边界审计、架构评审与独立端到端回归测试
