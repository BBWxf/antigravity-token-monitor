import fs from "node:fs";
import path from "node:path";
import type { CacheWriteMode, CacheWriteTtl, ModelPrice } from "../shared/types.js";

export interface RawUsageStep {
  conversationId: string;
  source: "app" | "cli";
  stepIndex: number;
  createdAt: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokensExact: number | null;
  cacheWriteTokensEstimated: number;
}

export interface StepCostResult {
  billableInputTokens: number;
  cacheWriteTokens: number;
  cacheWriteIsEstimated: boolean;
  inputCostUsd: number;
  outputCostUsd: number;
  cacheReadCostUsd: number;
  cacheWriteCostUsd: number;
  totalCostUsd: number;
  cacheSavingsUsd: number;
  isPriced: boolean;
}

export const DEFAULT_MODEL_PRICES: ModelPrice[] = [
  {
    key: "gemini-4-carbon",
    displayName: "Gemini 4 Carbon",
    provider: "Google",
    inputPer1M: 4.0,
    outputPer1M: 20.0,
    cacheReadPer1M: 0.2,
    cacheWritePer1M: 4.0,
    notes: "Google implicit caching has no write surcharge; output includes thinking tokens.",
  },
  {
    key: "gemini-4-argon",
    displayName: "Gemini 4 Argon",
    provider: "Google",
    inputPer1M: 4.0,
    outputPer1M: 20.0,
    cacheReadPer1M: 0.2,
    cacheWritePer1M: 4.0,
    notes: "Google implicit caching has no write surcharge; output includes thinking tokens.",
  },
  {
    key: "gemini-4-neon",
    displayName: "Gemini 4 Neon",
    provider: "Google",
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.15,
    cacheWritePer1M: 3.0,
    notes: "Google implicit caching has no write surcharge; output includes thinking tokens.",
  },
  {
    key: "gemini-4-hydrogen",
    displayName: "Gemini 4 Hydrogen",
    provider: "Google",
    inputPer1M: 1.5,
    outputPer1M: 7.5,
    cacheReadPer1M: 0.075,
    cacheWritePer1M: 1.5,
    notes: "Google implicit caching has no write surcharge; output includes thinking tokens.",
  },
  {
    key: "gemini-3.8-flash",
    displayName: "Gemini 3.8 Flash",
    provider: "Google",
    inputPer1M: 0.75,
    outputPer1M: 3.75,
    cacheReadPer1M: 0.075,
    cacheWritePer1M: 0.75,
    notes: "Google implicit caching has no write surcharge; output includes thinking tokens.",
  },
  {
    key: "gemini-3.5-flash-lite",
    displayName: "Gemini 3.5 Flash-Lite",
    provider: "Google",
    inputPer1M: 0.3,
    outputPer1M: 2.5,
    cacheReadPer1M: 0.03,
    cacheWritePer1M: 0.3,
    notes: "Google implicit caching has no write surcharge; output includes thinking tokens.",
  },
  {
    key: "gemini-3.1-pro",
    displayName: "Gemini 3.1 Pro",
    provider: "Google",
    inputPer1M: 2.0,
    outputPer1M: 12.0,
    cacheReadPer1M: 0.2,
    cacheWritePer1M: 2.0,
    longContextThreshold: 200000,
    longInputPer1M: 4.0,
    longOutputPer1M: 18.0,
    longCacheReadPer1M: 0.4,
    longCacheWritePer1M: 4.0,
    notes: "Tiered rate applies above 200K total input context.",
  },
  {
    key: "gemini-2.5-pro",
    displayName: "Gemini 2.5 Pro",
    provider: "Google",
    inputPer1M: 1.25,
    outputPer1M: 10.0,
    cacheReadPer1M: 0.125,
    cacheWritePer1M: 1.25,
    longContextThreshold: 200000,
    longInputPer1M: 2.5,
    longOutputPer1M: 15.0,
    longCacheReadPer1M: 0.25,
    longCacheWritePer1M: 2.5,
    notes: "Tiered rate applies above 200K total input context.",
  },
  {
    key: "gemini-2.5-flash",
    displayName: "Gemini 2.5 Flash",
    provider: "Google",
    inputPer1M: 0.3,
    outputPer1M: 2.5,
    cacheReadPer1M: 0.03,
    cacheWritePer1M: 0.3,
  },
  {
    key: "claude-opus-5-5",
    displayName: "Claude Opus 5.5",
    provider: "Anthropic",
    inputPer1M: 4.0,
    outputPer1M: 20.0,
    cacheReadPer1M: 0.2,
    cacheWritePer1M: 5.0,
    cacheWrite1hPer1M: 8.0,
    notes: "5m cache write 1.25x ($5.00), 1h cache write 2x ($8.00).",
  },
  {
    key: "claude-sonnet-5-5",
    displayName: "Claude Sonnet 5.5",
    provider: "Anthropic",
    inputPer1M: 2.0,
    outputPer1M: 10.0,
    cacheReadPer1M: 0.1,
    cacheWritePer1M: 2.5,
    cacheWrite1hPer1M: 4.0,
    notes: "5m cache write 1.25x ($2.50), 1h cache write 2x ($4.00).",
  },
  {
    key: "claude-haiku-5-5",
    displayName: "Claude Haiku 5.5",
    provider: "Anthropic",
    inputPer1M: 0.1,
    outputPer1M: 0.5,
    cacheReadPer1M: 0.01,
    cacheWritePer1M: 0.125,
    cacheWrite1hPer1M: 0.2,
    longContextThreshold: 100000,
    longInputPer1M: 0.5,
    longOutputPer1M: 2.5,
    longCacheReadPer1M: 0.05,
    longCacheWritePer1M: 0.625,
    notes: "Long-context tier applies above 100K total prompt tokens.",
  },
  {
    key: "claude-fable-5-2",
    displayName: "Claude Fable 5.2",
    provider: "Anthropic",
    inputPer1M: 8.0,
    outputPer1M: 40.0,
    cacheReadPer1M: 0.2,
    cacheWritePer1M: 10.0,
    cacheWrite1hPer1M: 16.0,
  },
  {
    key: "claude-sonnet-4-6",
    displayName: "Claude Sonnet 4.6",
    provider: "Anthropic",
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.3,
    cacheWritePer1M: 3.75,
    cacheWrite1hPer1M: 6.0,
    longContextThreshold: 200000,
    longInputPer1M: 6.0,
    longOutputPer1M: 22.5,
    longCacheReadPer1M: 0.6,
    longCacheWritePer1M: 7.5,
    notes: "Long-context tier applies above 200K total prompt tokens.",
  },
  {
    key: "claude-opus-4-6",
    displayName: "Claude Opus 4.6",
    provider: "Anthropic",
    inputPer1M: 5.0,
    outputPer1M: 25.0,
    cacheReadPer1M: 0.5,
    cacheWritePer1M: 6.25,
    cacheWrite1hPer1M: 10.0,
  },
  {
    key: "claude-sonnet-4-5",
    displayName: "Claude Sonnet 4.5",
    provider: "Anthropic",
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.3,
    cacheWritePer1M: 3.75,
    cacheWrite1hPer1M: 6.0,
    longContextThreshold: 200000,
    longInputPer1M: 6.0,
    longOutputPer1M: 22.5,
    longCacheReadPer1M: 0.6,
    longCacheWritePer1M: 7.5,
  },
  {
    key: "claude-haiku-4-5",
    displayName: "Claude Haiku 4.5",
    provider: "Anthropic",
    inputPer1M: 1.0,
    outputPer1M: 5.0,
    cacheReadPer1M: 0.1,
    cacheWritePer1M: 1.25,
    cacheWrite1hPer1M: 2.0,
  },
];

const DEFAULT_PRICE_MAP = new Map<string, ModelPrice>(
  DEFAULT_MODEL_PRICES.map((p) => [p.key, p]),
);

const SUFFIX_RE = /-(xhigh|high|medium|low|minimal|thinking|tiered|preview)$/i;

export function normalizeModelKey(rawModel: string): string {
  let normalized = (rawModel || "").trim().toLowerCase();
  if (!normalized) return "unknown";
  for (let i = 0; i < 3; i++) {
    const next = normalized.replace(SUFFIX_RE, "");
    if (next === normalized) break;
    normalized = next;
  }
  return normalized;
}

export function resolveModelPrice(
  rawModel: string,
  overrides: Record<string, ModelPrice>,
): ModelPrice | null {
  const rawLower = (rawModel || "").trim().toLowerCase();
  if (rawLower && overrides[rawLower]) {
    return overrides[rawLower];
  }
  if (rawLower && DEFAULT_PRICE_MAP.has(rawLower)) {
    return DEFAULT_PRICE_MAP.get(rawLower)!;
  }

  const normalized = normalizeModelKey(rawModel);
  if (overrides[normalized]) {
    return overrides[normalized];
  }
  if (DEFAULT_PRICE_MAP.has(normalized)) {
    return DEFAULT_PRICE_MAP.get(normalized)!;
  }

  // Longest prefix match in overrides first, then defaults
  const overrideKeys = Object.keys(overrides).sort((a, b) => b.length - a.length);
  for (const key of overrideKeys) {
    if (normalized.startsWith(key) && key.length >= 6) {
      return overrides[key];
    }
  }
  const defaultKeys = Array.from(DEFAULT_PRICE_MAP.keys()).sort((a, b) => b.length - a.length);
  for (const key of defaultKeys) {
    if (normalized.startsWith(key)) {
      return DEFAULT_PRICE_MAP.get(key)!;
    }
  }
  return null;
}

export function getMergedPricingList(overrides: Record<string, ModelPrice>): ModelPrice[] {
  const merged = new Map<string, ModelPrice>();
  for (const base of DEFAULT_MODEL_PRICES) {
    const ov = overrides[base.key];
    if (ov) {
      merged.set(base.key, {
        ...base,
        ...ov,
        key: base.key,
        isCustom: false,
        isOverridden: true,
      });
    } else {
      merged.set(base.key, { ...base, isCustom: false, isOverridden: false });
    }
  }
  for (const [key, ov] of Object.entries(overrides)) {
    if (!merged.has(key)) {
      merged.set(key, { ...ov, key, isCustom: true, isOverridden: true });
    }
  }
  return Array.from(merged.values());
}

function getOverridesFilePath(dataDir: string): string {
  return path.join(dataDir, "pricing-overrides.json");
}

export function loadOverrides(dataDir: string): Record<string, ModelPrice> {
  const fp = getOverridesFilePath(dataDir);
  try {
    if (!fs.existsSync(fp)) return {};
    const raw = fs.readFileSync(fp, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, ModelPrice>;
    }
  } catch (err) {
    console.error("[token-monitor] Failed to load pricing overrides:", err);
  }
  return {};
}

export function saveOverrides(
  dataDir: string,
  overrides: Record<string, ModelPrice>,
): Record<string, ModelPrice> {
  fs.mkdirSync(dataDir, { recursive: true });
  const fp = getOverridesFilePath(dataDir);
  const tmp = `${fp}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(overrides, null, 2), "utf8");
  fs.renameSync(tmp, fp);
  return overrides;
}

export function resetOverrides(
  dataDir: string,
  key?: string,
): Record<string, ModelPrice> {
  if (!key) {
    return saveOverrides(dataDir, {});
  }
  const current = loadOverrides(dataDir);
  const norm = normalizeModelKey(key);
  delete current[key];
  delete current[norm];
  return saveOverrides(dataDir, current);
}

export function computeStepCost(
  step: RawUsageStep,
  price: ModelPrice | null,
  cacheWriteMode: CacheWriteMode,
  cacheWriteTtl: CacheWriteTtl,
): StepCostResult {
  const hasExactCw = step.cacheWriteTokensExact !== null;
  let cacheWriteTokens = 0;
  let cacheWriteIsEstimated = false;

  if (hasExactCw) {
    cacheWriteTokens = Math.max(0, step.cacheWriteTokensExact ?? 0);
  } else if (cacheWriteMode === "estimated") {
    // Only Anthropic models charge a cache-write premium; Gemini implicit cache writes are billed at standard input rate
    if (price?.provider === "Anthropic" || step.model.toLowerCase().includes("claude")) {
      cacheWriteTokens = Math.max(0, step.cacheWriteTokensEstimated);
      cacheWriteIsEstimated = cacheWriteTokens > 0;
    }
  }

  const billableInputTokens =
    !hasExactCw && cacheWriteTokens > 0
      ? Math.max(0, step.inputTokens - cacheWriteTokens)
      : step.inputTokens;

  if (!price) {
    return {
      billableInputTokens,
      cacheWriteTokens,
      cacheWriteIsEstimated,
      inputCostUsd: 0,
      outputCostUsd: 0,
      cacheReadCostUsd: 0,
      cacheWriteCostUsd: 0,
      totalCostUsd: 0,
      cacheSavingsUsd: 0,
      isPriced: false,
    };
  }

  const totalPromptContext = step.inputTokens + step.cacheReadTokens;
  const isLong =
    typeof price.longContextThreshold === "number" &&
    price.longContextThreshold > 0 &&
    totalPromptContext > price.longContextThreshold;

  const inRate = isLong && price.longInputPer1M != null ? price.longInputPer1M : price.inputPer1M;
  const outRate = isLong && price.longOutputPer1M != null ? price.longOutputPer1M : price.outputPer1M;
  const crRate = isLong && price.longCacheReadPer1M != null ? price.longCacheReadPer1M : price.cacheReadPer1M;

  let cwRate: number;
  if (isLong && price.longCacheWritePer1M != null) {
    cwRate = price.longCacheWritePer1M;
  } else if (cacheWriteTtl === "1h" && price.cacheWrite1hPer1M != null) {
    cwRate = price.cacheWrite1hPer1M;
  } else {
    cwRate = price.cacheWritePer1M;
  }

  const inputCostUsd = (billableInputTokens / 1_000_000) * inRate;
  const outputCostUsd = (step.outputTokens / 1_000_000) * outRate;
  const cacheReadCostUsd = (step.cacheReadTokens / 1_000_000) * crRate;
  const cacheWriteCostUsd = (cacheWriteTokens / 1_000_000) * cwRate;
  const totalCostUsd = inputCostUsd + outputCostUsd + cacheReadCostUsd + cacheWriteCostUsd;
  const cacheSavingsUsd = (step.cacheReadTokens / 1_000_000) * Math.max(0, inRate - crRate);

  return {
    billableInputTokens,
    cacheWriteTokens,
    cacheWriteIsEstimated,
    inputCostUsd,
    outputCostUsd,
    cacheReadCostUsd,
    cacheWriteCostUsd,
    totalCostUsd,
    cacheSavingsUsd,
    isPriced: true,
  };
}
