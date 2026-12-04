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
  timeZone?: string;
}

export interface DashboardTotals {
  requests: number;
  conversations: number;
  appConversations: number;
  cliConversations: number;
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
  };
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
