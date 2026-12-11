import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CacheWriteMode,
  CacheWriteTtl,
  ConversationSummaryItem,
  DailySummary,
  DashboardPayload,
  ModelSummary,
  PricingConfigPayload,
  SourceFilter,
  SourceKind,
  UsageQueryParams,
} from "../shared/types.js";
import {
  computeStepCost,
  getMergedPricingList,
  loadOverrides,
  normalizeModelKey,
  resolveModelPrice,
  type RawUsageStep,
} from "./pricing.js";
import {
  deleteArchivedConversations,
  syncAndMergeArchive,
  type MergedDataset,
} from "./archive.js";
import { scanAllTimings } from "./timing.js";

interface CachedTranscript {
  mtimeMs: number;
  size: number;
  steps: RawUsageStep[];
  firstUserMessage: string;
}

interface CachedTitles {
  mtimeKey: string;
  titles: Map<string, string>;
}

const transcriptCache = new Map<string, CachedTranscript>();
const titleCache = new Map<string, CachedTitles>();

function safeStat(fp: string): fs.Stats | null {
  try {
    return fs.statSync(fp);
  } catch {
    return null;
  }
}

function cleanSnippet(raw: string): string {
  const cleaned = raw
    .replace(/<\/?USER_REQUEST>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 80 ? `${cleaned.slice(0, 77)}...` : cleaned;
}

function parseTranscriptFile(
  filePath: string,
  conversationId: string,
  source: SourceKind,
): CachedTranscript | null {
  const st = safeStat(filePath);
  if (!st || !st.isFile()) return null;

  const cached = transcriptCache.get(filePath);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached;
  }

  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }

  const steps: RawUsageStep[] = [];
  let lastKnownModel = "";
  let firstUserMessage = "";
  const fallbackIso = st.mtime.toISOString();

  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (!firstUserMessage && obj.source === "USER" && typeof obj.content === "string") {
      firstUserMessage = cleanSnippet(obj.content);
    }

    if (typeof obj.model === "string" && obj.model.trim()) {
      lastKnownModel = obj.model.trim();
    }

    const hasTokenField =
      obj.input_tokens != null ||
      obj.output_tokens != null ||
      obj.cache_read_tokens != null ||
      obj.cache_write_tokens != null ||
      obj.cache_creation_input_tokens != null ||
      obj.cache_creation_tokens != null;

    if (!hasTokenField) continue;

    const inputTokens = Math.max(0, Number(obj.input_tokens) || 0);
    const outputTokens = Math.max(0, Number(obj.output_tokens) || 0);
    const cacheReadTokens = Math.max(0, Number(obj.cache_read_tokens) || 0);

    const exactCwRaw =
      obj.cache_write_tokens ??
      obj.cache_creation_input_tokens ??
      obj.cache_creation_tokens;
    const cacheWriteTokensExact =
      typeof exactCwRaw === "number" && Number.isFinite(exactCwRaw)
        ? Math.max(0, exactCwRaw)
        : null;

    const model =
      typeof obj.model === "string" && obj.model.trim()
        ? obj.model.trim()
        : lastKnownModel || "unknown";

    const createdAt =
      typeof obj.created_at === "string" && obj.created_at.trim()
        ? obj.created_at.trim()
        : fallbackIso;

    const stepIndex =
      typeof obj.step_index === "number" && Number.isFinite(obj.step_index)
        ? obj.step_index
        : steps.length;

    steps.push({
      conversationId,
      source,
      stepIndex,
      createdAt,
      model,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokensExact,
      cacheWriteTokensEstimated: 0,
    });
  }

  for (let i = 0; i < steps.length - 1; i++) {
    const cur = steps[i];
    const next = steps[i + 1];
    if (cur.cacheWriteTokensExact === null && next.cacheReadTokens > cur.cacheReadTokens) {
      cur.cacheWriteTokensEstimated = Math.min(
        cur.inputTokens,
        next.cacheReadTokens - cur.cacheReadTokens,
      );
    }
  }

  const entry: CachedTranscript = {
    mtimeMs: st.mtimeMs,
    size: st.size,
    steps,
    firstUserMessage,
  };
  transcriptCache.set(filePath, entry);
  return entry;
}

export interface SqliteDatabaseLike {
  prepare(sql: string): { all(): Array<Record<string, unknown>> };
  close(): void;
}

export interface SqliteModuleLike {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteDatabaseLike;
}

let cachedSqlite: SqliteModuleLike | null | undefined;

export function getSqlite(): SqliteModuleLike | null {
  if (cachedSqlite !== undefined) return cachedSqlite;
  try {
    // Dynamically load node:sqlite so Node 18/20 degrades gracefully without crashing
    const mod = require("node:sqlite") as SqliteModuleLike;
    cachedSqlite = mod && typeof mod.DatabaseSync === "function" ? mod : null;
  } catch {
    cachedSqlite = null;
  }
  return cachedSqlite;
}

function loadConversationTitles(dbPath: string): Map<string, string> {
  const sqlite = getSqlite();
  if (!sqlite) return new Map();

  const dbStat = safeStat(dbPath);
  if (!dbStat) return new Map();

  const walStat = safeStat(`${dbPath}-wal`);
  const mtimeKey = `${dbStat.mtimeMs}:${dbStat.size}:${walStat?.mtimeMs ?? 0}:${walStat?.size ?? 0}`;
  const cached = titleCache.get(dbPath);
  if (cached && cached.mtimeKey === mtimeKey) {
    return cached.titles;
  }

  const titles = new Map<string, string>();
  let db: SqliteDatabaseLike | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare("SELECT conversation_id, title FROM conversation_summaries")
      .all();
    for (const row of rows) {
      const cid = typeof row.conversation_id === "string" ? row.conversation_id : "";
      const title = typeof row.title === "string" ? row.title.trim() : "";
      if (cid && title) {
        titles.set(cid, title);
      }
    }
    titleCache.set(dbPath, { mtimeKey, titles });
  } catch (err) {
    console.error(`[token-monitor] Read-only SQLite warning (${dbPath}):`, err);
    if (cached) return cached.titles;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }
  return titles;
}

export function getDefaultGeminiDir(): string {
  return path.join(os.homedir(), ".gemini");
}

export function resolveTimeZone(requested?: string): string {
  const candidates = [
    requested,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    "UTC",
  ];
  for (const tz of candidates) {
    if (!tz) continue;
    try {
      new Intl.DateTimeFormat("en-CA", { timeZone: tz });
      return tz;
    } catch {
      // try next
    }
  }
  return "UTC";
}

export function createDateFormatter(timeZone: string): (iso: string) => string {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const cache = new Map<string, string>();
  return (iso: string): string => {
    const hit = cache.get(iso);
    if (hit) return hit;
    const ms = Date.parse(iso);
    const out = Number.isFinite(ms) ? fmt.format(new Date(ms)) : iso.slice(0, 10);
    cache.set(iso, out);
    return out;
  };
}

export interface ScannedDataset {
  steps: RawUsageStep[];
  titles: Map<string, string>;
  fallbackTitles: Map<string, string>;
}

export function scanLocalData(geminiDir: string): ScannedDataset {
  const roots: Array<{ source: SourceKind; dir: string }> = [
    { source: "app", dir: path.join(geminiDir, "antigravity") },
    { source: "cli", dir: path.join(geminiDir, "antigravity-cli") },
  ];

  const steps: RawUsageStep[] = [];
  const titles = new Map<string, string>();
  const fallbackTitles = new Map<string, string>();

  for (const root of roots) {
    const dbTitles = loadConversationTitles(path.join(root.dir, "conversation_summaries.db"));
    for (const [cid, title] of dbTitles) {
      titles.set(`${root.source}:${cid}`, title);
    }

    const brainDir = path.join(root.dir, "brain");
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(brainDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const convId = entry.name;
      const transcriptPath = path.join(
        brainDir,
        convId,
        ".system_generated",
        "logs",
        "transcript.jsonl",
      );
      const parsed = parseTranscriptFile(transcriptPath, convId, root.source);
      if (!parsed) continue;
      if (parsed.firstUserMessage) {
        fallbackTitles.set(`${root.source}:${convId}`, parsed.firstUserMessage);
      }
      for (const step of parsed.steps) {
        steps.push(step);
      }
    }
  }

  return { steps, titles, fallbackTitles };
}

export function loadMergedDataset(
  geminiDir: string,
  dataDir: string,
  includeArchived = true,
): MergedDataset & { timingAvailable: boolean } {
  const liveData = scanLocalData(geminiDir);
  const { available: timingAvailable, map: liveTimings } = scanAllTimings(geminiDir);
  const merged = syncAndMergeArchive(dataDir, liveData, liveTimings, includeArchived);
  return { ...merged, timingAvailable };
}

export function syncArchiveNow(geminiDir: string, dataDir: string): void {
  loadMergedDataset(geminiDir, dataDir, true);
}

export function purgeArchivedConversations(
  geminiDir: string,
  dataDir: string,
  options: { conversationKeys?: string[]; clearAllDeleted?: boolean },
): { deletedCount: number; remainingDeletedCount: number } {
  const liveData = scanLocalData(geminiDir);
  const liveConvKeys = new Set<string>();
  for (const step of liveData.steps) {
    liveConvKeys.add(`${step.source}:${step.conversationId}`);
  }
  return deleteArchivedConversations(dataDir, liveConvKeys, options);
}

export function getPricingConfig(geminiDir: string, dataDir: string): PricingConfigPayload {
  const overrides = loadOverrides(dataDir);
  const models = getMergedPricingList(overrides);
  const { steps } = loadMergedDataset(geminiDir, dataDir, true);
  const unpricedSet = new Set<string>();
  for (const s of steps) {
    if (!resolveModelPrice(s.model, overrides)) {
      unpricedSet.add(s.model);
    }
  }
  return {
    models,
    unpricedObserved: Array.from(unpricedSet).sort(),
  };
}

export function aggregateUsage(
  geminiDir: string,
  dataDir: string,
  params: UsageQueryParams = {},
): DashboardPayload {
  const sourceFilter: SourceFilter =
    params.source === "app" || params.source === "cli" ? params.source : "all";
  const cacheWriteMode: CacheWriteMode =
    params.cacheWriteMode === "estimated" ? "estimated" : "exact";
  const cacheWriteTtl: CacheWriteTtl = params.cacheWriteTtl === "1h" ? "1h" : "5m";
  const includeArchived = params.includeArchived !== false;
  const timeZone = resolveTimeZone(params.timeZone);
  const toLocalDate = createDateFormatter(timeZone);

  const startDate =
    params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)
      ? params.startDate
      : null;
  const endDate =
    params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate)
      ? params.endDate
      : null;
  const modelFilter =
    params.modelFilter && params.modelFilter.trim() && params.modelFilter !== "all"
      ? params.modelFilter.trim()
      : null;

  const { steps, titles, fallbackTitles, liveConvKeys, archiveInfo } = loadMergedDataset(
    geminiDir,
    dataDir,
    includeArchived,
  );
  const overrides = loadOverrides(dataDir);

  let minDate: string | null = null;
  let maxDate: string | null = null;
  const availableModelSet = new Set<string>();

  for (const step of steps) {
    if (sourceFilter !== "all" && step.source !== sourceFilter) continue;
    const d = toLocalDate(step.createdAt);
    if (!minDate || d < minDate) minDate = d;
    if (!maxDate || d > maxDate) maxDate = d;
    if (startDate && d < startDate) continue;
    if (endDate && d > endDate) continue;
    availableModelSet.add(step.model);
  }

  let requests = 0;
  let inputTokens = 0;
  let billableInputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let cacheWriteIsEstimated = false;
  let inputCostUsd = 0;
  let outputCostUsd = 0;
  let cacheReadCostUsd = 0;
  let cacheWriteCostUsd = 0;
  let totalCostUsd = 0;
  let cacheSavingsUsd = 0;

  const unpricedModels = new Set<string>();
  const dailyMap = new Map<string, DailySummary>();
  const modelMap = new Map<string, ModelSummary>();
  const convMap = new Map<
    string,
    ConversationSummaryItem & { modelCounts: Map<string, number> }
  >();

  for (const step of steps) {
    if (sourceFilter !== "all" && step.source !== sourceFilter) continue;
    const date = toLocalDate(step.createdAt);
    if (startDate && date < startDate) continue;
    if (endDate && date > endDate) continue;
    if (
      modelFilter &&
      step.model !== modelFilter &&
      normalizeModelKey(step.model) !== modelFilter
    ) {
      continue;
    }

    const price = resolveModelPrice(step.model, overrides);
    const cost = computeStepCost(step, price, cacheWriteMode, cacheWriteTtl);
    if (!cost.isPriced) {
      unpricedModels.add(step.model);
    }
    if (cost.cacheWriteIsEstimated) {
      cacheWriteIsEstimated = true;
    }

    requests += 1;
    inputTokens += step.inputTokens;
    billableInputTokens += cost.billableInputTokens;
    outputTokens += step.outputTokens;
    cacheReadTokens += step.cacheReadTokens;
    cacheWriteTokens += cost.cacheWriteTokens;
    inputCostUsd += cost.inputCostUsd;
    outputCostUsd += cost.outputCostUsd;
    cacheReadCostUsd += cost.cacheReadCostUsd;
    cacheWriteCostUsd += cost.cacheWriteCostUsd;
    totalCostUsd += cost.totalCostUsd;
    cacheSavingsUsd += cost.cacheSavingsUsd;

    const stepTotalTokens = step.inputTokens + step.cacheReadTokens + step.outputTokens;

    let daily = dailyMap.get(date);
    if (!daily) {
      daily = {
        date,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        inputCostUsd: 0,
        outputCostUsd: 0,
        cacheReadCostUsd: 0,
        cacheWriteCostUsd: 0,
        totalCostUsd: 0,
      };
      dailyMap.set(date, daily);
    }
    daily.requests += 1;
    daily.inputTokens += cost.billableInputTokens;
    daily.outputTokens += step.outputTokens;
    daily.cacheReadTokens += step.cacheReadTokens;
    daily.cacheWriteTokens += cost.cacheWriteTokens;
    daily.totalTokens += stepTotalTokens;
    daily.inputCostUsd += cost.inputCostUsd;
    daily.outputCostUsd += cost.outputCostUsd;
    daily.cacheReadCostUsd += cost.cacheReadCostUsd;
    daily.cacheWriteCostUsd += cost.cacheWriteCostUsd;
    daily.totalCostUsd += cost.totalCostUsd;

    let mod = modelMap.get(step.model);
    if (!mod) {
      const pricingKey = price?.key ?? normalizeModelKey(step.model);
      const inferredProvider = step.model.toLowerCase().includes("claude")
        ? "Anthropic"
        : step.model.toLowerCase().includes("gemini")
          ? "Google"
          : "Other";
      mod = {
        model: step.model,
        displayName: price?.displayName ?? step.model,
        provider: price?.provider ?? inferredProvider,
        pricingKey,
        isPriced: cost.isPriced,
        requests: 0,
        inputTokens: 0,
        billableInputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        inputCostUsd: 0,
        outputCostUsd: 0,
        cacheReadCostUsd: 0,
        cacheWriteCostUsd: 0,
        totalCostUsd: 0,
        costShare: 0,
      };
      modelMap.set(step.model, mod);
    }
    mod.requests += 1;
    mod.inputTokens += step.inputTokens;
    mod.billableInputTokens += cost.billableInputTokens;
    mod.outputTokens += step.outputTokens;
    mod.cacheReadTokens += step.cacheReadTokens;
    mod.cacheWriteTokens += cost.cacheWriteTokens;
    mod.totalTokens += stepTotalTokens;
    mod.inputCostUsd += cost.inputCostUsd;
    mod.outputCostUsd += cost.outputCostUsd;
    mod.cacheReadCostUsd += cost.cacheReadCostUsd;
    mod.cacheWriteCostUsd += cost.cacheWriteCostUsd;
    mod.totalCostUsd += cost.totalCostUsd;

    const convKey = `${step.source}:${step.conversationId}`;
    let conv = convMap.get(convKey);
    if (!conv) {
      const title =
        titles.get(convKey) ||
        fallbackTitles.get(convKey) ||
        `会话 ${step.conversationId.slice(0, 8)}`;
      conv = {
        id: step.conversationId,
        title,
        source: step.source,
        isArchived: !liveConvKeys.has(convKey),
        primaryModel: step.model,
        firstTimestamp: step.createdAt,
        lastTimestamp: step.createdAt,
        date,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        totalCostUsd: 0,
        modelCounts: new Map<string, number>(),
      };
      convMap.set(convKey, conv);
    }
    conv.requests += 1;
    conv.inputTokens += cost.billableInputTokens;
    conv.outputTokens += step.outputTokens;
    conv.cacheReadTokens += step.cacheReadTokens;
    conv.cacheWriteTokens += cost.cacheWriteTokens;
    conv.totalTokens += stepTotalTokens;
    conv.totalCostUsd += cost.totalCostUsd;
    if (step.createdAt < conv.firstTimestamp) conv.firstTimestamp = step.createdAt;
    if (step.createdAt >= conv.lastTimestamp) {
      conv.lastTimestamp = step.createdAt;
      conv.date = date;
    }
    conv.modelCounts.set(step.model, (conv.modelCounts.get(step.model) ?? 0) + 1);
  }

  let appConversations = 0;
  let cliConversations = 0;
  let archivedConversations = 0;
  const allConvs: ConversationSummaryItem[] = [];
  for (const conv of convMap.values()) {
    if (conv.source === "app") appConversations += 1;
    else cliConversations += 1;
    if (conv.isArchived) archivedConversations += 1;

    let topModel = conv.primaryModel;
    let topCount = -1;
    for (const [m, c] of conv.modelCounts) {
      if (c > topCount) {
        topModel = m;
        topCount = c;
      }
    }
    allConvs.push({
      id: conv.id,
      title: conv.title,
      source: conv.source,
      isArchived: conv.isArchived,
      primaryModel: topModel,
      firstTimestamp: conv.firstTimestamp,
      lastTimestamp: conv.lastTimestamp,
      date: conv.date,
      requests: conv.requests,
      inputTokens: conv.inputTokens,
      outputTokens: conv.outputTokens,
      cacheReadTokens: conv.cacheReadTokens,
      cacheWriteTokens: conv.cacheWriteTokens,
      totalTokens: conv.totalTokens,
      totalCostUsd: conv.totalCostUsd,
    });
  }
  allConvs.sort((a, b) => b.lastTimestamp.localeCompare(a.lastTimestamp));

  const daily = Array.from(dailyMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date),
  );

  const byModel = Array.from(modelMap.values())
    .map((m) => ({
      ...m,
      costShare: totalCostUsd > 0 ? m.totalCostUsd / totalCostUsd : 0,
    }))
    .sort((a, b) => b.totalCostUsd - a.totalCostUsd || b.totalTokens - a.totalTokens);

  const totalInputAll = inputTokens + cacheReadTokens;
  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const cacheHitRate = totalInputAll > 0 ? cacheReadTokens / totalInputAll : 0;

  return {
    generatedAt: new Date().toISOString(),
    timeZone,
    filters: {
      startDate,
      endDate,
      source: sourceFilter,
      cacheWriteMode,
      cacheWriteTtl,
      modelFilter,
      includeArchived,
    },
    archiveInfo,
    availableDateRange: { minDate, maxDate },
    availableModels: Array.from(availableModelSet).sort(),
    totals: {
      requests,
      conversations: allConvs.length,
      appConversations,
      cliConversations,
      archivedConversations,
      inputTokens,
      billableInputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      cacheWriteIsEstimated,
      totalTokens,
      cacheHitRate,
      inputCostUsd,
      outputCostUsd,
      cacheReadCostUsd,
      cacheWriteCostUsd,
      totalCostUsd,
      cacheSavingsUsd,
      unpricedModels: Array.from(unpricedModels).sort(),
    },
    daily,
    byModel,
    conversations: allConvs.slice(0, 120),
    totalConversationCount: allConvs.length,
  };
}
