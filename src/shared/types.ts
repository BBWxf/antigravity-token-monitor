export type SourceKind = "app" | "cli";
export type SourceFilter = "all" | "app" | "cli";
export type CacheWriteMode = "exact" | "estimated";
export type CacheWriteTtl = "5m" | "1h";

export interface ModelPrice {
  key: string;
  displayName: string;
  provider: "Google" | "Anthropic" | "Other";
  inputPer1M: number;
  outputPer1M: number;
  cacheReadPer1M: number;
  cacheWritePer1M: number;
  cacheWrite1hPer1M?: number;
  longContextThreshold?: number;
  longInputPer1M?: number;
  longOutputPer1M?: number;
  longCacheReadPer1M?: number;
  longCacheWritePer1M?: number;
  isCustom?: boolean;
  isOverridden?: boolean;
  notes?: string;
}

export interface UsageQueryParams {
  startDate?: string;
  endDate?: string;
  source?: SourceFilter;
  cacheWriteMode?: CacheWriteMode;
  cacheWriteTtl?: CacheWriteTtl;
  modelFilter?: string;
  includeArchived?: boolean;
  timeZone?: string;
}

export interface DashboardTotals {
  requests: number;
  conversations: number;
  appConversations: number;
  cliConversations: number;
  archivedConversations: number;
  inputTokens: number;
  billableInputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWriteIsEstimated: boolean;
  totalTokens: number;
  cacheHitRate: number;
  inputCostUsd: number;
  outputCostUsd: number;
  cacheReadCostUsd: number;
  cacheWriteCostUsd: number;
  totalCostUsd: number;
  cacheSavingsUsd: number;
  unpricedModels: string[];
}

export interface DailySummary {
  date: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  inputCostUsd: number;
  outputCostUsd: number;
  cacheReadCostUsd: number;
  cacheWriteCostUsd: number;
  totalCostUsd: number;
}

export interface ModelSummary {
  model: string;
  displayName: string;
  provider: "Google" | "Anthropic" | "Other";
  pricingKey: string;
  isPriced: boolean;
  requests: number;
  inputTokens: number;
  billableInputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  inputCostUsd: number;
  outputCostUsd: number;
  cacheReadCostUsd: number;
  cacheWriteCostUsd: number;
  totalCostUsd: number;
  costShare: number;
}

export interface ConversationSummaryItem {
  id: string;
  title: string;
  source: SourceKind;
  isArchived: boolean;
  primaryModel: string;
  firstTimestamp: string;
  lastTimestamp: string;
  date: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  totalCostUsd: number;
}

export interface ArchiveInfo {
  totalArchivedConversations: number;
  deletedArchivedConversations: number;
  lastSyncedAt: string | null;
}

export interface DashboardPayload {
  generatedAt: string;
  timeZone: string;
  filters: {
    startDate: string | null;
    endDate: string | null;
    source: SourceFilter;
    cacheWriteMode: CacheWriteMode;
    cacheWriteTtl: CacheWriteTtl;
    modelFilter: string | null;
    includeArchived: boolean;
  };
  archiveInfo: ArchiveInfo;
  availableDateRange: {
    minDate: string | null;
    maxDate: string | null;
  };
  availableModels: string[];
  totals: DashboardTotals;
  daily: DailySummary[];
  byModel: ModelSummary[];
  conversations: ConversationSummaryItem[];
  totalConversationCount: number;
}

export interface PricingConfigPayload {
  models: ModelPrice[];
  unpricedObserved: string[];
}

export interface OpenMonitorPayload {
  dashboard: DashboardPayload;
  pricing: PricingConfigPayload;
}

export type PerfSortKey = "time" | "ttft" | "total" | "speed" | "output";
export type SortDir = "asc" | "desc";

export interface PerformanceQueryParams extends UsageQueryParams {
  sortBy?: PerfSortKey;
  sortDir?: SortDir;
  limit?: number;
}

export interface LatencyStats {
  avg: number | null;
  p50: number | null;
  p90: number | null;
  min: number | null;
  max: number | null;
}

export interface RequestPerfItem {
  key: string;
  conversationId: string;
  conversationTitle: string;
  source: SourceKind;
  isArchived: boolean;
  stepIndex: number;
  startedAt: string;
  model: string;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  ttftMs: number;
  totalMs: number;
  generationMs: number;
  tokensPerSec: number | null;
}

export interface ModelPerfSummary {
  model: string;
  requests: number;
  outputTokens: number;
  ttftMs: LatencyStats;
  totalMs: LatencyStats;
  tokensPerSec: LatencyStats;
}

export interface PerformancePayload {
  generatedAt: string;
  timeZone: string;
  timingAvailable: boolean;
  unavailableReason: string | null;
  filters: {
    startDate: string | null;
    endDate: string | null;
    source: SourceFilter;
    modelFilter: string | null;
    includeArchived: boolean;
    sortBy: PerfSortKey;
    sortDir: SortDir;
    limit: number;
  };
  summary: {
    timedRequests: number;
    untimedRequests: number;
    outputTokens: number;
    ttftMs: LatencyStats;
    totalMs: LatencyStats;
    tokensPerSec: LatencyStats;
  };
  byModel: ModelPerfSummary[];
  requests: RequestPerfItem[];
  totalMatched: number;
}

export type UpdateCheckTrigger = "manual" | "auto";

export interface UpdateStatusPayload {
  /** 当前运行中的插件版本（构建时注入） */
  currentVersion: string;
  /** 是否开启每日自动检查（默认 false） */
  autoCheckEnabled: boolean;
  /** 最近一次成功或失败的检查时间（ISO） */
  lastCheckedAt: string | null;
  /** 最近一次检查的触发方式 */
  lastCheckTrigger: UpdateCheckTrigger | null;
  /** 最近一次成功获取到的最新正式版本号（不含 v 前缀） */
  latestVersion: string | null;
  /** 最新版本的发布名称 */
  releaseName: string | null;
  /** 最新版本的发布时间（ISO） */
  publishedAt: string | null;
  /** 最新版本发布页（仅允许本仓库 GitHub 地址） */
  releaseUrl: string;
  /** latestVersion 是否高于 currentVersion */
  hasUpdate: boolean;
  /** 最近一次检查失败的原因（成功时为 null） */
  lastError: string | null;
  /** 本次调用是否真正发起了网络请求 */
  checkedNow: boolean;
}
