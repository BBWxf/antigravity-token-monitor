import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { RESOURCE_MIME_TYPE, RESOURCE_URI_META_KEY } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import {
  getMergedPricingList,
  loadOverrides,
  normalizeModelKey,
  resetOverrides,
  saveOverrides,
} from "./pricing.js";
import {
  aggregateUsage,
  getDefaultGeminiDir,
  getPricingConfig,
  purgeArchivedConversations,
  syncArchiveNow,
} from "./scanner.js";
import { aggregatePerformance } from "./performance.js";
import {
  CURRENT_VERSION,
  checkForUpdates,
  getUpdateStatus,
  runAutoCheckIfDue,
  setAutoCheckEnabled,
} from "./updater.js";
import type { ModelPrice, OpenMonitorPayload } from "../shared/types.js";

const APP_RESOURCE_URI = "ui://token-monitor/dashboard.html";

function parseCliArgs(argv: string[]): {
  dataDir: string;
  geminiDir: string;
  backgroundSync: boolean;
} {
  let dataDir = path.join(
    os.homedir(),
    ".gemini",
    "antigravity",
    "plugin_data",
    "token-monitor",
  );
  let geminiDir = getDefaultGeminiDir();
  let backgroundSync = true;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--data-dir" && argv[i + 1]) {
      dataDir = argv[++i];
    } else if (arg.startsWith("--data-dir=")) {
      dataDir = arg.slice("--data-dir=".length);
    } else if (arg === "--gemini-dir" && argv[i + 1]) {
      geminiDir = argv[++i];
    } else if (arg.startsWith("--gemini-dir=")) {
      geminiDir = arg.slice("--gemini-dir=".length);
    } else if (arg === "--no-background-sync") {
      backgroundSync = false;
    }
  }

  return { dataDir, geminiDir, backgroundSync };
}

function getAppHtmlPath(): string {
  if (process.env.TOKEN_MONITOR_APP_HTML) {
    return process.env.TOKEN_MONITOR_APP_HTML;
  }
  return path.join(__dirname, "app.html");
}

function loadAppHtml(): string {
  const htmlPath = getAppHtmlPath();
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`UI bundle not found at ${htmlPath}`);
  }
  return fs.readFileSync(htmlPath, "utf8");
}

function formatSummaryText(payload: OpenMonitorPayload): string {
  const { dashboard } = payload;
  const { totals, filters } = dashboard;
  const rangeLabel =
    filters.startDate || filters.endDate
      ? `${filters.startDate ?? "..."} ~ ${filters.endDate ?? "..."}`
      : "全部时间";
  const fmtInt = (n: number) => Math.round(n).toLocaleString("en-US");
  const fmtUsd = (n: number) =>
    n === 0 ? "$0.00" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
  const cwLabel =
    filters.cacheWriteMode === "estimated"
      ? `${fmtInt(totals.cacheWriteTokens)} (估算)`
      : "N/A (精确模式：本地未单独记录)";

  const archivedNote =
    totals.archivedConversations > 0
      ? `，含 ${totals.archivedConversations} 个已删归档`
      : "";

  return [
    `Antigravity Token 监控 (${rangeLabel}, 来源: ${filters.source})`,
    `- 总 Token: ${fmtInt(totals.totalTokens)} | 请求数: ${fmtInt(totals.requests)} | 会话数: ${fmtInt(totals.conversations)} (App ${totals.appConversations} / CLI ${totals.cliConversations}${archivedNote})`,
    `- 细化: 输入 ${fmtInt(totals.billableInputTokens)} | 输出(含Thinking) ${fmtInt(totals.outputTokens)} | 缓存读取 ${fmtInt(totals.cacheReadTokens)} (命中率 ${(totals.cacheHitRate * 100).toFixed(1)}%) | 缓存写入 ${cwLabel}`,
    `- 官方 API 等额费用: ${fmtUsd(totals.totalCostUsd)} USD (缓存读取已节省约 ${fmtUsd(totals.cacheSavingsUsd)} USD)`,
  ].join("\n");
}

const UsageQuerySchema = z.object({
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("Start date YYYY-MM-DD (inclusive)"),
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe("End date YYYY-MM-DD (inclusive)"),
  source: z
    .enum(["all", "app", "cli"])
    .optional()
    .describe("Filter by Antigravity App, CLI, or all"),
  cacheWriteMode: z
    .enum(["exact", "estimated"])
    .optional()
    .describe("exact (default) or estimated (Claude cache write inference)"),
  cacheWriteTtl: z
    .enum(["5m", "1h"])
    .optional()
    .describe("Anthropic cache write TTL multiplier when estimating"),
  modelFilter: z.string().optional().describe("Optional raw model filter"),
  includeArchived: z
    .boolean()
    .optional()
    .describe("Include deleted conversations preserved in local archive (default true)"),
  timeZone: z.string().optional().describe("IANA timeZone for local date bucketing"),
});

const ModelPriceInputSchema = z.object({
  key: z.string().min(1),
  displayName: z.string().min(1),
  provider: z.enum(["Google", "Anthropic", "Other"]),
  inputPer1M: z.number().min(0),
  outputPer1M: z.number().min(0),
  cacheReadPer1M: z.number().min(0),
  cacheWritePer1M: z.number().min(0),
  cacheWrite1hPer1M: z.number().min(0).optional(),
  longContextThreshold: z.number().min(0).optional(),
  longInputPer1M: z.number().min(0).optional(),
  longOutputPer1M: z.number().min(0).optional(),
  longCacheReadPer1M: z.number().min(0).optional(),
  longCacheWritePer1M: z.number().min(0).optional(),
  notes: z.string().optional(),
});

const SaveOverridesSchema = z.object({
  overrides: z.array(ModelPriceInputSchema).min(1),
});

const ResetOverridesSchema = z.object({
  modelKey: z.string().optional(),
});

const DeleteArchivedSchema = z.object({
  conversationKeys: z.array(z.string().min(1)).optional(),
  clearAllDeleted: z.boolean().optional(),
});

const SetAutoCheckSchema = z.object({
  enabled: z.boolean().describe("Enable daily automatic update check (GitHub Releases only)"),
});

const PerformanceQuerySchema = UsageQuerySchema.extend({
  sortBy: z.enum(["time", "ttft", "total", "speed", "output"]).optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
});

async function main() {
  const { dataDir, geminiDir, backgroundSync } = parseCliArgs(process.argv.slice(2));

  const server = new McpServer(
    {
      name: "agy-token-monitor",
      version: CURRENT_VERSION,
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    },
  );

  server.registerResource(
    "Token Monitor Dashboard",
    APP_RESOURCE_URI,
    {
      title: "Antigravity Token Monitor UI",
      description: "Interactive local token usage and USD API billing dashboard",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async (uri) => {
      const html = loadAppHtml();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      };
    },
  );

  server.registerTool(
    "open_token_monitor",
    {
      title: "Token Monitor",
      description:
        "Open the Antigravity local read-only Token Monitor & USD API billing dashboard (covers App & CLI).",
      inputSchema: UsageQuerySchema,
      _meta: {
        ui: {
          resourceUri: APP_RESOURCE_URI,
        },
        [RESOURCE_URI_META_KEY]: APP_RESOURCE_URI,
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "Token Monitor" },
            { type: "global", title: "Token Monitor" },
          ],
        },
      },
    },
    async (args) => {
      const dashboard = aggregateUsage(geminiDir, dataDir, args ?? {});
      const pricing = getPricingConfig(geminiDir, dataDir);
      const payload: OpenMonitorPayload = { dashboard, pricing };
      return {
        content: [{ type: "text", text: formatSummaryText(payload) }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "query_token_usage",
    {
      title: "Query Token Usage",
      description: "App-only query for filtered Antigravity token usage and USD cost.",
      inputSchema: UsageQuerySchema,
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const dashboard = aggregateUsage(geminiDir, dataDir, args ?? {});
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: dashboard as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "get_pricing_config",
    {
      title: "Get Pricing Config",
      description: "App-only tool to read built-in and customized USD pricing rules.",
      inputSchema: z.object({}),
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    async () => {
      const pricing = getPricingConfig(geminiDir, dataDir);
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: pricing as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "save_pricing_overrides",
    {
      title: "Save Pricing Overrides",
      description: "App-only tool to save custom USD API unit prices per 1M tokens.",
      inputSchema: SaveOverridesSchema,
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    async ({ overrides }) => {
      const current = loadOverrides(dataDir);
      for (const item of overrides) {
        const key = normalizeModelKey(item.key);
        const entry: ModelPrice = {
          key,
          displayName: item.displayName.trim() || key,
          provider: item.provider,
          inputPer1M: item.inputPer1M,
          outputPer1M: item.outputPer1M,
          cacheReadPer1M: item.cacheReadPer1M,
          cacheWritePer1M: item.cacheWritePer1M,
          cacheWrite1hPer1M: item.cacheWrite1hPer1M,
          longContextThreshold: item.longContextThreshold,
          longInputPer1M: item.longInputPer1M,
          longOutputPer1M: item.longOutputPer1M,
          longCacheReadPer1M: item.longCacheReadPer1M,
          longCacheWritePer1M: item.longCacheWritePer1M,
          notes: item.notes,
        };
        current[key] = entry;
      }
      saveOverrides(dataDir, current);
      const pricing = {
        models: getMergedPricingList(current),
        unpricedObserved: getPricingConfig(geminiDir, dataDir).unpricedObserved,
      };
      return {
        content: [{ type: "text", text: "saved" }],
        structuredContent: pricing as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "reset_pricing_overrides",
    {
      title: "Reset Pricing Overrides",
      description: "App-only tool to reset one or all customized USD model prices.",
      inputSchema: ResetOverridesSchema,
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    async ({ modelKey }) => {
      const next = resetOverrides(dataDir, modelKey);
      const pricing = {
        models: getMergedPricingList(next),
        unpricedObserved: getPricingConfig(geminiDir, dataDir).unpricedObserved,
      };
      return {
        content: [{ type: "text", text: "reset" }],
        structuredContent: pricing as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "query_request_performance",
    {
      title: "Query Request Performance",
      description:
        "App-only query for per-request latency (TTFT, total) and output speed (tok/s).",
      inputSchema: PerformanceQuerySchema,
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    async (args) => {
      const payload = aggregatePerformance(geminiDir, dataDir, args ?? {});
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "delete_archived_conversations",
    {
      title: "Delete Archived Conversations",
      description:
        "App-only tool to permanently remove deleted-conversation records from the local usage archive.",
      inputSchema: DeleteArchivedSchema,
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    async ({ conversationKeys, clearAllDeleted }) => {
      const result = purgeArchivedConversations(geminiDir, dataDir, {
        conversationKeys,
        clearAllDeleted,
      });
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: result as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "get_update_status",
    {
      title: "Get Update Status",
      description:
        "App-only tool to read cached plugin update status. Only contacts GitHub Releases when the user enabled daily auto-check and 24h have passed.",
      inputSchema: z.object({}),
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    async () => {
      const status = await getUpdateStatus(dataDir);
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "check_for_updates",
    {
      title: "Check For Updates",
      description:
        "App-only tool triggered by the manual 'check for updates' button; queries the public GitHub Releases API once and only reports the latest version.",
      inputSchema: z.object({}),
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    async () => {
      const status = await checkForUpdates(dataDir, "manual");
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "set_update_auto_check",
    {
      title: "Set Update Auto Check",
      description: "App-only tool to enable or disable the daily automatic update check (default off).",
      inputSchema: SetAutoCheckSchema,
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    async ({ enabled }) => {
      const status = setAutoCheckEnabled(dataDir, enabled);
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    `[token-monitor] MCP server ready (geminiDir=${geminiDir}, dataDir=${dataDir})`,
  );

  if (backgroundSync) {
    const runBgSync = () => {
      try {
        syncArchiveNow(geminiDir, dataDir);
      } catch (err) {
        console.error("[token-monitor] Background archive sync warning:", err);
      }
    };
    const initialTimer = setTimeout(runBgSync, 1500);
    initialTimer.unref();
    const intervalTimer = setInterval(runBgSync, 60_000);
    intervalTimer.unref();

    const stopTimers = () => {
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
    };
    process.stdin.once("end", stopTimers);
    process.stdin.once("close", stopTimers);
  }

  // 可选自动检查更新：默认关闭；仅在用户开启且距上次检查超过 24 小时时才联网
  const updateInitialTimer = setTimeout(() => void runAutoCheckIfDue(dataDir), 5_000);
  updateInitialTimer.unref();
  const updateIntervalTimer = setInterval(() => void runAutoCheckIfDue(dataDir), 60 * 60 * 1000);
  updateIntervalTimer.unref();
  const stopUpdateTimers = () => {
    clearTimeout(updateInitialTimer);
    clearInterval(updateIntervalTimer);
  };
  process.stdin.once("end", stopUpdateTimers);
  process.stdin.once("close", stopUpdateTimers);
}

main().catch((err) => {
  console.error("[token-monitor] Fatal error:", err);
  process.exit(1);
});
