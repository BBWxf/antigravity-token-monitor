import type {
  LatencyStats,
  ModelPerfSummary,
  PerfSortKey,
  PerformancePayload,
  PerformanceQueryParams,
  RequestPerfItem,
  SortDir,
  SourceFilter,
} from "../shared/types.js";
import { normalizeModelKey } from "./pricing.js";
import { createDateFormatter, loadMergedDataset, resolveTimeZone } from "./scanner.js";

function computeLatencyStats(values: number[]): LatencyStats {
  const n = values.length;
  if (n === 0) {
    return { avg: null, p50: null, p90: null, min: null, max: null };
  }
  const sorted = [...values].sort((a, b) => a - b);
  let sum = 0;
  for (const v of sorted) sum += v;
  const p50Idx = Math.max(0, Math.min(n - 1, Math.ceil(0.5 * n) - 1));
  const p90Idx = Math.max(0, Math.min(n - 1, Math.ceil(0.9 * n) - 1));
  return {
    avg: sum / n,
    p50: sorted[p50Idx],
    p90: sorted[p90Idx],
    min: sorted[0],
    max: sorted[n - 1],
  };
}

function compareRequests(
  a: RequestPerfItem,
  b: RequestPerfItem,
  sortBy: PerfSortKey,
  sortDir: SortDir,
  startMsMap: Map<string, number>,
): number {
  const factor = sortDir === "asc" ? 1 : -1;

  if (sortBy === "speed") {
    const aNull = a.tokensPerSec === null;
    const bNull = b.tokensPerSec === null;
    if (aNull && bNull) {
      return ((startMsMap.get(b.key) ?? 0) - (startMsMap.get(a.key) ?? 0));
    }
    if (aNull) return 1;
    if (bNull) return -1;
    const diff = (a.tokensPerSec as number) - (b.tokensPerSec as number);
    if (diff !== 0) return diff * factor;
  } else if (sortBy === "ttft") {
    const diff = a.ttftMs - b.ttftMs;
    if (diff !== 0) return diff * factor;
  } else if (sortBy === "total") {
    const diff = a.totalMs - b.totalMs;
    if (diff !== 0) return diff * factor;
  } else if (sortBy === "output") {
    const diff = a.outputTokens - b.outputTokens;
    if (diff !== 0) return diff * factor;
  } else {
    const diff = (startMsMap.get(a.key) ?? 0) - (startMsMap.get(b.key) ?? 0);
    if (diff !== 0) return diff * factor;
  }

  return (startMsMap.get(b.key) ?? 0) - (startMsMap.get(a.key) ?? 0);
}

export function aggregatePerformance(
  geminiDir: string,
  dataDir: string,
  params: PerformanceQueryParams = {},
): PerformancePayload {
  const sourceFilter: SourceFilter =
    params.source === "app" || params.source === "cli" ? params.source : "all";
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

  const sortBy: PerfSortKey =
    params.sortBy === "ttft" ||
    params.sortBy === "total" ||
    params.sortBy === "speed" ||
    params.sortBy === "output"
      ? params.sortBy
      : "time";
  const sortDir: SortDir = params.sortDir === "asc" ? "asc" : "desc";
  const rawLimit = typeof params.limit === "number" && Number.isFinite(params.limit) ? params.limit : 300;
  const limit = Math.max(1, Math.min(1000, Math.round(rawLimit)));

  const {
    steps,
    titles,
    fallbackTitles,
    timings: timingMap,
    liveConvKeys,
    timingAvailable,
  } = loadMergedDataset(geminiDir, dataDir, includeArchived);

  const unavailableReason = timingAvailable
    ? null
    : `读取请求计时需要 Node.js 22.5+（当前 ${process.version}），请升级 Node 后重启 Antigravity。`;

  const items: RequestPerfItem[] = [];
  const startMsMap = new Map<string, number>();
  let untimedRequests = 0;
  let totalOutputTokens = 0;

  const ttftList: number[] = [];
  const totalList: number[] = [];
  const speedList: number[] = [];

  const modelGroups = new Map<
    string,
    {
      requests: number;
      outputTokens: number;
      ttft: number[];
      total: number[];
      speed: number[];
    }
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

    const timingKey = `${step.source}:${step.conversationId}:${step.stepIndex}`;
    const timing = timingMap.get(timingKey);
    if (!timing) {
      untimedRequests += 1;
      continue;
    }

    const ttftMs = Math.max(0, timing.firstTokenMs - timing.startMs);
    const totalMs = Math.max(ttftMs, timing.completedMs - timing.startMs);
    const generationMs = Math.max(0, totalMs - ttftMs);

    const tokensPerSec =
      step.outputTokens > 0 && totalMs > 0
        ? step.outputTokens / (totalMs / 1000)
        : null;

    const convKey = `${step.source}:${step.conversationId}`;
    const conversationTitle =
      titles.get(convKey) ||
      fallbackTitles.get(convKey) ||
      `会话 ${step.conversationId.slice(0, 8)}`;

    const item: RequestPerfItem = {
      key: timingKey,
      conversationId: step.conversationId,
      conversationTitle,
      source: step.source,
      isArchived: !liveConvKeys.has(convKey),
      stepIndex: step.stepIndex,
      startedAt: new Date(timing.startMs).toISOString(),
      model: step.model,
      inputTokens: step.inputTokens,
      cacheReadTokens: step.cacheReadTokens,
      outputTokens: step.outputTokens,
      ttftMs,
      totalMs,
      generationMs,
      tokensPerSec,
    };

    items.push(item);
    startMsMap.set(timingKey, timing.startMs);

    totalOutputTokens += step.outputTokens;
    ttftList.push(ttftMs);
    totalList.push(totalMs);
    if (tokensPerSec !== null) {
      speedList.push(tokensPerSec);
    }

    let group = modelGroups.get(step.model);
    if (!group) {
      group = { requests: 0, outputTokens: 0, ttft: [], total: [], speed: [] };
      modelGroups.set(step.model, group);
    }
    group.requests += 1;
    group.outputTokens += step.outputTokens;
    group.ttft.push(ttftMs);
    group.total.push(totalMs);
    if (tokensPerSec !== null) {
      group.speed.push(tokensPerSec);
    }
  }

  const byModel: ModelPerfSummary[] = Array.from(modelGroups.entries())
    .map(([model, g]) => ({
      model,
      requests: g.requests,
      outputTokens: g.outputTokens,
      ttftMs: computeLatencyStats(g.ttft),
      totalMs: computeLatencyStats(g.total),
      tokensPerSec: computeLatencyStats(g.speed),
    }))
    .sort((a, b) => b.requests - a.requests || b.outputTokens - a.outputTokens);

  items.sort((a, b) => compareRequests(a, b, sortBy, sortDir, startMsMap));

  return {
    generatedAt: new Date().toISOString(),
    timeZone,
    timingAvailable,
    unavailableReason,
    filters: {
      startDate,
      endDate,
      source: sourceFilter,
      modelFilter,
      includeArchived,
      sortBy,
      sortDir,
      limit,
    },
    summary: {
      timedRequests: items.length,
      untimedRequests,
      outputTokens: totalOutputTokens,
      ttftMs: computeLatencyStats(ttftList),
      totalMs: computeLatencyStats(totalList),
      tokensPerSec: computeLatencyStats(speedList),
    },
    byModel,
    requests: items.slice(0, limit),
    totalMatched: items.length,
  };
}
