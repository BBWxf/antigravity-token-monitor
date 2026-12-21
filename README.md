# Antigravity Token Monitor

一个专为 **Google Antigravity (App & CLI)** 打造的原生 **MCP App** 插件，纯本地只读统计 Token 消耗与官方 API 等额费用（USD），**零封号风险**。

## 功能特性

- **零封号风险**：只读扫描本地 `~/.gemini/antigravity` 与 `~/.gemini/antigravity-cli` 日志及本地摘要数据库，不读取账号鉴权、不拦截网络；默认不发起任何外部请求（仅在你手动点击「检查更新」或主动开启每日自动检查后，请求 GitHub Releases 公开接口获取版本号）。
- **App + CLI 双端汇总**：统一统计桌面端 App 与命令行 CLI 的会话用量，支持在面板顶部一键切换 `全部` / `App` / `CLI`。
- **细化 Token 指标**：
  - **总 Token 消耗**
  - **输入 (`input_tokens`)**
  - **输出 (`output_tokens`)**：已包含内部 Thinking（思考）Token
  - **缓存读取 (`cache_read_tokens`)**：附带缓存命中率与缓存节省金额
  - **缓存写入 (`cache_write_tokens`)**：支持 **精确模式**（默认）与 **估算模式 (Claude)** 切换
- **按日期区间筛选**：支持 `今日`、`近 7 天`、`近 30 天`、`本月`、`全部` 及任意自定义起止日期，并附带每日 Token 分布与每日费用趋势图。
- **官方 API 等额计费面板 (USD)**：内置主流 Google Gemini 与 Anthropic Claude 官方单价，支持在界面中直接修改、恢复默认或新增自定义模型单价（持久化保存在插件数据目录）。
- **删对话不丢记录（本地自动归档）**：后台每 60 秒及每次查询时自动将扫描到的 Token 消耗、会话标题与请求计时增量归档到插件数据目录 `${PLUGIN_DATA}/usage-archive.json`；后续在 Antigravity 中删除对话，历史消耗与性能统计依然完整保留，并支持在界面一键切换「含已删归档 / 仅现存」或手动清理已删归档。
- **会话明细与导出**：支持按会话标题/模型搜索、按时间/费用/Token 排序及导出 CSV。
- **请求性能监控**：统计每次 API 请求的首字延时（TTFT）、总延时与输出速度（tok/s），提供平均 / P50 / P90 汇总、按模型对比及单条请求明细排序与 CSV 导出。
- **原生外观集成**：直接集成到 Antigravity 左侧导航栏与右侧辅助栏，自动适配浅色 / 深色主题，面板内所有交互均不消耗任何大模型 Token。
- **检查更新（可选联网）**：面板右上角「⇪ 检查更新」按钮可手动检查新版本；「每天自动检查一次」默认关闭。只提示新版本，不自动下载或替换文件。

---

## 快速安装

> **前置要求**：本机已安装 [Node.js](https://nodejs.org/)（推荐 v22+；Node 18/20 也可运行，自动降级从对话日志提取会话标题）。

### 方式一：一键命令安装（推荐，支持 `git pull` 更新）

仓库根目录本身即为可直接加载的 Antigravity 插件结构（已包含编译好的 `dist/server.cjs` 与 `dist/app.html`，无需 `npm install`）。

- **Windows PowerShell**：

```powershell
git clone https://github.com/BBWxf/antigravity-token-monitor.git "$env:USERPROFILE\.gemini\config\plugins\token-monitor"
```

- **macOS / Linux**：

```bash
git clone https://github.com/BBWxf/antigravity-token-monitor.git ~/.gemini/config/plugins/token-monitor
```

后续如需更新，进入该目录执行 `git pull` 并重启或刷新 MCP Servers 即可。

### 方式二：无 Git 安装（下载 Release 压缩包）

1. 前往 [Releases](https://github.com/BBWxf/antigravity-token-monitor/releases) 下载最新版本的 `token-monitor-v1.3.1.zip` 并解压。
2. **Windows 用户**：直接双击解压目录中的 `install.bat` 即可自动完成安装。
3. **macOS / Linux 用户**：将解压后的 `token-monitor` 文件夹复制到 `~/.gemini/config/plugins/token-monitor`。

---

## 如何在 Antigravity App 中打开

安装完成后（如未立刻显示，可在设置中的 **MCP Servers** 刷新或重启一次 Antigravity App）：

1. **左侧导航栏（全屏视图）**：点击左侧栏中的 **Token Monitor** 入口。
2. **右侧辅助栏（边聊边看）**：点击聊天面板右上角 `+` 菜单，选择 **Token Monitor**。
3. **对话内唤起**：在任意对话中直接输入“打开 Token Monitor”或“查看今天消耗了多少 Token”。

---

## 计费与口径说明

1. **关于 Thinking（思考）Token**：Antigravity 本地日志中的 `output_tokens` 已包含思考 Token；Google Gemini 与 Anthropic Claude 官方 API 均将思考 Token 按与普通输出相同的单价计费，因此统计与计费均完全一致。
2. **关于缓存写入 (`cache_write_tokens`)**：
   - Antigravity 本地日志当前未单独记录该字段。
   - **精确模式（默认）**：如实显示 `N/A`，不造数。
   - **估算模式 (Claude)**：按同一会话相邻调用 `cache_read_tokens` 的正向增量推算缓存写入量（支持选择 `5m 1.25×` 或 `1h 2×`），并自动从普通输入 Token 中扣除对应数值以避免重复计费。Google Gemini 的隐式缓存无写入溢价，按标准输入单价计算。

---

## 请求性能口径说明

「请求性能」标签页只读解析本地 `<geminiDir>/{antigravity,antigravity-cli}/conversations/<id>.db` 中的步骤计时数据，并与本地 `transcript.jsonl` 按步骤索引匹配（需要 **Node.js 22.5+**；旧版本 Node 会自动降级提示并保留其他统计功能）：

1. **首字/首包延时 (TTFT)**：`收到首个可见内容或工具块时间 − 请求开始时间`（在思考模型或工具调用场景下，可能包含思考及服务端工具参数缓冲耗时）。
2. **总延时**：`请求完成时间 − 请求开始时间`（Antigravity 客户端本地记录，含网络往返耗时）。
3. **输出速度 (`tok/s`)**：采用端到端吞吐口径 **`输出 Token(含 Thinking) ÷ 总延时`**。相比 `输出 ÷ (总延时 − 首字延时)`，该口径可避免思考阶段及工具调用整包缓冲造成的数千 `tok/s` 虚高，不同模型间可直接横向对比。

---

## 检查更新说明

- **手动检查**：点击面板右上角「⇪ 检查更新」，立即请求一次 `https://api.github.com/repos/BBWxf/antigravity-token-monitor/releases/latest`，弹窗显示当前版本、最新版本与上次检查时间。
- **自动检查（默认关闭）**：在弹窗中勾选「每天自动检查一次」后，距上次检查超过 24 小时才会再次请求；发现新版本时在面板顶部提示。
- **隐私与安全**：请求由本地 MCP 服务端发起，不携带任何账号凭据、不上传任何本地数据；发布页链接只允许打开本仓库的 GitHub 地址。开关与检查结果保存在 `${PLUGIN_DATA}/update-check.json`。
- **网络受限时**：公司内网或代理无法访问 GitHub 时，只会在弹窗中显示失败原因，不影响其他统计功能。
- **如何升级**：Git 安装用户在插件目录执行 `git pull`；ZIP 安装用户下载新版压缩包覆盖安装。完成后刷新 MCP Servers 或重启 Antigravity。

---

## 本地开发与构建

```bash
npm install
npm run build         # 构建单文件 UI (dist/app.html) 与服务端 (dist/server.cjs)
npm run verify        # 使用内置测试数据运行端到端 MCP 协议校验
npm run deploy        # 安装到本机 ~/.gemini/config/plugins/token-monitor
npm run pack:release  # 生成 release/token-monitor-v1.3.1.zip 发布包
```

## License

[MIT](./LICENSE) © 2026 BBWxf
