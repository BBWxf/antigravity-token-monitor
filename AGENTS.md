# Antigravity Token Monitor (`AGENTS.md`)

这是一个专为 **Google Antigravity (App & CLI)** 打造的原生 **MCP App** 插件，纯本地只读统计 Token 消耗、官方 API 等额费用（USD）以及单条 API 请求的首字延时（TTFT）/ 总延时 / 输出速度；另提供可选的「检查更新」（仅请求 GitHub Releases 公开接口）。

---

## 常用构建、验证与部署命令

> **Windows PowerShell 注意事项**：本机 PowerShell 执行策略拦截 `npm.ps1` / `npx.ps1`，且 PowerShell 5.1 不支持 `&&`；请统一使用 `npm.cmd`、`.\node_modules\.bin\tsc.cmd` 并用 `;` 分隔命令。

```powershell
# TypeScript 类型检查
.\node_modules\.bin\tsc.cmd --noEmit

# 构建单文件 UI (dist/app.html) 与 CJS 服务端 (dist/server.cjs)
npm.cmd run build

# 使用合成数据运行端到端 MCP 协议校验（含 PASS 1~8；PASS 8 使用本机模拟 GitHub 接口，不访问外网）
npm.cmd run verify

# 使用本机真实 Antigravity 数据运行端到端校验
node --no-warnings scripts/verify-server.mjs --live

# 部署到本机插件目录 (%USERPROFILE%\.gemini\config\plugins\token-monitor)
npm.cmd run deploy

# 打包发布 ZIP (release/token-monitor-vX.Y.Z.zip)
npm.cmd run pack:release
```

---

## 高层架构

仓库根目录本身即为可加载的 Antigravity 插件结构（`dist/server.cjs` 与 `dist/app.html` 已纳入 Git 版本控制，用户 `git clone` 后无需 `npm install` 即可直接加载）：

- [plugin.json](./plugin.json)：插件清单与建议提示词。
- [mcp_config.json](./mcp_config.json)：MCP Server 启动配置（`agy-token-monitor`，使用 `${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}`）。
- `src/shared/`：前后端共享 TypeScript 类型定义（[types.ts](./src/shared/types.ts)）。
- `src/server/`：
  - [index.ts](./src/server/index.ts)：Stdio MCP Server，注册 UI 资源 `ui://token-monitor/dashboard.html`、入口工具 `open_token_monitor`（支持 `aux_pane` 与 `global`）以及 `app-only` 查询/配置工具（`query_token_usage`、`query_request_performance`、`get_pricing_config`、`save_pricing_overrides`、`reset_pricing_overrides`、`delete_archived_conversations`、`get_update_status`、`check_for_updates`、`set_update_auto_check`）；连接就绪后自动每 60 秒后台增量同步本地持久化账本，并每小时判断是否需要执行已开启的每日自动检查更新。
  - [updater.ts](./src/server/updater.ts)：可选联网检查更新。仅请求 `api.github.com/repos/BBWxf/antigravity-token-monitor/releases/latest`（不带凭据、10 秒超时、并发请求复用），只比较版本号、不下载文件；状态与开关存于 `${PLUGIN_DATA}/update-check.json`；发布页链接仅允许本仓库 GitHub 地址。当前版本号由 `scripts/build-server.mjs` 从 `package.json` 通过 esbuild `define`（`__TM_VERSION__`）注入。
  - [archive.ts](./src/server/archive.ts)：在 `${PLUGIN_DATA}/usage-archive.json` 维护只增不减的本地持久化账本（保存步骤 Token、会话标题与请求计时，原子落盘），使 Antigravity 删除对话后历史统计与性能数据依然完整保留，并支持手动清除已删归档。
  - [scanner.ts](./src/server/scanner.ts)：扫描本地日志、读取只读标题数据库、合并持久化归档并按日期/来源/模型聚合 Token 用量。
  - [pricing.ts](./src/server/pricing.ts)：内置模型 USD 官方单价与持久化单价覆盖。
  - [timing.ts](./src/server/timing.ts)：使用 `node:sqlite` 只读读取 `conversations/*.db` 中 `steps.metadata` 的 protobuf 计时字段。
  - [performance.ts](./src/server/performance.ts)：按与 `scanner.ts` 一致的筛选条件聚合单条请求及模型粒度的 TTFT / 总延时 / 输出速度统计（含 `avg`/`P50`/`P90`）与排序分页。
- `src/ui/`：React + Vite 单文件前端（[App.tsx](./src/ui/App.tsx) 及 `components/` 下的趋势图、计费面板、会话明细、请求性能面板、[UpdatePanel.tsx](./src/ui/components/UpdatePanel.tsx) 检查更新按钮/弹窗/新版本横幅）；外部链接统一通过 `useMcpApp().openLink`（MCP Apps `ui/open-link`）交给宿主打开。

---

## 本地数据来源与口径

- **Token 用量**：扫描 `~/.gemini/{antigravity,antigravity-cli}/brain/<id>/.system_generated/logs/transcript.jsonl`，含 `mtime`/`size` 缓存；`CHECKPOINT` 步骤自动继承最近已知模型；`output_tokens` 已包含内部 Thinking Token。
- **会话标题**：通过 `node:sqlite` 只读打开 `conversation_summaries.db` 获取标题，旧版本 Node 降级提取 `transcript.jsonl` 首条用户消息。
- **持久化归档账本**：每次查询以及 MCP Server 运行期间每 60 秒自动增量归档所有已扫描会话的 Token 用量、标题与请求计时至 `${PLUGIN_DATA}/usage-archive.json`；原对话从 Antigravity 删除后仍默认计入统计并标记 `已删归档`，可在面板切换 `含已删归档 / 仅现存` 或手动移除单条/全部已删归档。
- **请求计时**：只读打开 `conversations/<id>.db`（含 `-wal` 变更追踪的缓存键），解析 `steps.metadata` protobuf 顶层字段：
  - 字段 `1`：请求开始时间；字段 `6`：首字时间；字段 `7`（缺失时用 `8`）：完成时间；
  - 字段 `9`：LLM usage 子消息（必需字段，用于排除同样带有 `1/6/7` 的工具执行步骤）。
  - 输出速度按端到端吞吐口径 `output_tokens / 总延时` 计算（避免 Antigravity 下思考阶段与工具调用整包缓冲导致的 `输出 ÷ (总延时 - 首字延时)` 虚高）。

---

## 关键运行时约束

1. **零封号风险底线**：严禁添加账号鉴权读取、流量拦截，以及对 `~/.gemini/antigravity` 或 `~/.gemini/antigravity-cli` 目录的任何写操作。持久化配置只允许写入 `${PLUGIN_DATA}`。**唯一允许的外部网络请求**是 `updater.ts` 对 GitHub Releases 公开接口的无凭据 GET，且只能由用户手动点击「检查更新」或用户主动开启的每日自动检查（默认关闭、最多 24 小时一次）触发；失败必须静默降级，不得自动下载或替换插件文件；不得新增其他联网行为。联网请求只在 Node 服务端发起，不得放开 UI 的 CSP。
2. **Protobuf varint 解析**：JavaScript 位运算会截断为 32 位，解析秒级时间戳（约 `1.8e9`）时必须使用乘法累加（`* 2 ** shift`）。
3. **Node.js 兼容性**：`require("node:sqlite")` 必须保持在 `scanner.ts` 的 `getSqlite()` `try/catch` 内动态加载（esbuild 目标 `node18`、`external: ["node:sqlite"]`）；在 Node < 22.5 下计时功能应友好降级提示，不得导致服务崩溃。
4. **隐私安全**：`scripts/verify-server.mjs` 默认只能使用合成测试数据，不得将本机真实路径、日志或会话 ID 提交到仓库。更新检查校验必须通过环境变量 `TOKEN_MONITOR_UPDATE_URL` 指向脚本内的本机模拟服务（包括 `--live` 模式），禁止在校验中访问真实 GitHub。
5. **MCP App CSP**：默认禁止外部脚本与网络请求、不保留 `localStorage`/`IndexedDB`，所有 UI 静态资源须打包进单一 `dist/app.html`（小于 10 MiB），所有工具响应小于 1 MiB。
6. **版本号来源**：服务端版本号（MCP `serverInfo.version` 与更新比较基准）只来自 `package.json`，不要在源码中硬编码；发布的 Git tag 必须为 `vX.Y.Z` 格式并与 `package.json`、`plugin.json` 一致，否则用户端检查更新会误判。

---

## 发布新版本流程

> **直接发布约定**：每次完成一个版本的修改并通过全部校验后，直接走完下方全流程并推送到 `main`、发布 GitHub 正式版 Release，无需在提交或推送前再次询问用户确认。

1. 修改代码并更新 `package.json`、`plugin.json` 与 `README.md` 中的版本号。
2. 执行 `.\node_modules\.bin\tsc.cmd --noEmit`、`npm.cmd run build`、`npm.cmd run verify`、`node --no-warnings scripts/verify-server.mjs --live`。
3. 执行 `npm.cmd run deploy` 部署到本机插件目录。
4. 执行 `npm.cmd run pack:release`，将变更（含 `dist/server.cjs` 与 `dist/app.html`）直接提交并推送到 `main`，然后使用 `gh release create vX.Y.Z` 上传发布压缩包（必须发布为正式版而非 draft/prerelease，`releases/latest` 才能检测到）。
