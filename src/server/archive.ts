import fs from "node:fs";
import path from "node:path";
import type { ArchiveInfo, SourceKind } from "../shared/types.js";
import type { RawUsageStep } from "./pricing.js";
import type { ScannedDataset } from "./scanner.js";
import type { StepTiming } from "./timing.js";

export interface ArchivedStep {
  stepIndex: number;
  createdAt: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokensExact: number | null;
  cacheWriteTokensEstimated: number;
}

export interface ArchivedConversation {
  id: string;
  source: SourceKind;
  title: string;
  steps: Record<string, ArchivedStep>;
  timings: Record<string, StepTiming>;
  firstSeenAt: string;
  lastUpdatedAt: string;
}

export interface UsageArchiveFile {
  version: 1;
  updatedAt: string;
  conversations: Record<string, ArchivedConversation>;
}

interface CachedArchiveEntry {
  mtimeKey: string;
  archive: UsageArchiveFile;
}

const ARCHIVE_FILENAME = "usage-archive.json";
const archiveCache = new Map<string, CachedArchiveEntry>();
let tmpSeq = 0;

function getArchivePath(dataDir: string): string {
  return path.join(dataDir, ARCHIVE_FILENAME);
}

function safeStat(fp: string): fs.Stats | null {
  try {
    return fs.statSync(fp);
  } catch {
    return null;
  }
}

function createEmptyArchive(): UsageArchiveFile {
  return {
    version: 1,
    updatedAt: "",
    conversations: {},
  };
}

function sanitizeStep(raw: unknown): ArchivedStep | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const stepIndex = Number(r.stepIndex);
  if (!Number.isFinite(stepIndex)) return null;
  const createdAt = typeof r.createdAt === "string" ? r.createdAt : "";
  const model = typeof r.model === "string" && r.model.trim() ? r.model.trim() : "unknown";
  const inputTokens = Math.max(0, Number(r.inputTokens) || 0);
  const outputTokens = Math.max(0, Number(r.outputTokens) || 0);
  const cacheReadTokens = Math.max(0, Number(r.cacheReadTokens) || 0);
  const exactRaw = r.cacheWriteTokensExact;
  const cacheWriteTokensExact =
    typeof exactRaw === "number" && Number.isFinite(exactRaw) ? Math.max(0, exactRaw) : null;
  const cacheWriteTokensEstimated = Math.max(0, Number(r.cacheWriteTokensEstimated) || 0);
  return {
    stepIndex,
    createdAt,
    model,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokensExact,
    cacheWriteTokensEstimated,
  };
}

function sanitizeTiming(raw: unknown): StepTiming | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const startMs = Number(r.startMs);
  const firstTokenMs = Number(r.firstTokenMs);
  const completedMs = Number(r.completedMs);
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(firstTokenMs) ||
    !Number.isFinite(completedMs) ||
    firstTokenMs < startMs ||
    completedMs < firstTokenMs
  ) {
    return null;
  }
  return { startMs, firstTokenMs, completedMs };
}

function parseArchiveFile(rawText: string): UsageArchiveFile | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const rawConvs = obj.conversations;
  if (!rawConvs || typeof rawConvs !== "object" || Array.isArray(rawConvs)) return null;

  const conversations: Record<string, ArchivedConversation> = {};
  for (const [key, val] of Object.entries(rawConvs as Record<string, unknown>)) {
    if (!val || typeof val !== "object" || Array.isArray(val)) continue;
    const c = val as Record<string, unknown>;
    const source: SourceKind | null =
      c.source === "app" || c.source === "cli" ? c.source : null;
    const id = typeof c.id === "string" && c.id.trim() ? c.id.trim() : "";
    if (!source || !id) continue;

    const steps: Record<string, ArchivedStep> = {};
    if (c.steps && typeof c.steps === "object" && !Array.isArray(c.steps)) {
      for (const [sk, sv] of Object.entries(c.steps as Record<string, unknown>)) {
        const clean = sanitizeStep(sv);
        if (clean) steps[sk] = clean;
      }
    }

    const timings: Record<string, StepTiming> = {};
    if (c.timings && typeof c.timings === "object" && !Array.isArray(c.timings)) {
      for (const [tk, tv] of Object.entries(c.timings as Record<string, unknown>)) {
        const clean = sanitizeTiming(tv);
        if (clean) timings[tk] = clean;
      }
    }

    const canonicalKey = `${source}:${id}`;
    conversations[canonicalKey] = {
      id,
      source,
      title: typeof c.title === "string" ? c.title : "",
      steps,
      timings,
      firstSeenAt: typeof c.firstSeenAt === "string" ? c.firstSeenAt : "",
      lastUpdatedAt: typeof c.lastUpdatedAt === "string" ? c.lastUpdatedAt : "",
    };
    void key;
  }

  return {
    version: 1,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : "",
    conversations,
  };
}

export function loadArchive(dataDir: string): UsageArchiveFile {
  const fp = getArchivePath(dataDir);
  const st = safeStat(fp);
  if (!st || !st.isFile()) {
    const empty = createEmptyArchive();
    archiveCache.delete(fp);
    return empty;
  }

  const mtimeKey = `${st.mtimeMs}:${st.size}`;
  const cached = archiveCache.get(fp);
  if (cached && cached.mtimeKey === mtimeKey) {
    return cached.archive;
  }

  try {
    const raw = fs.readFileSync(fp, "utf8");
    const parsed = parseArchiveFile(raw);
    if (parsed) {
      archiveCache.set(fp, { mtimeKey, archive: parsed });
      return parsed;
    }
    // Preserve corrupted archive as a backup instead of silently discarding data
    const backup = `${fp}.corrupt.${Date.now()}.json`;
    try {
      fs.copyFileSync(fp, backup);
      console.error(`[token-monitor] Corrupted usage archive backed up to ${backup}`);
    } catch {
      // ignore backup failure
    }
  } catch (err) {
    console.error("[token-monitor] Failed to read usage archive:", err);
    if (cached) return cached.archive;
  }
  return createEmptyArchive();
}

export function saveArchive(dataDir: string, archive: UsageArchiveFile): boolean {
  const fp = getArchivePath(dataDir);
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    tmpSeq += 1;
    const tmp = `${fp}.${process.pid}.${tmpSeq}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(archive), "utf8");
    try {
      fs.renameSync(tmp, fp);
    } catch {
      // Fallback on Windows if target file is momentarily scanned by AV
      fs.copyFileSync(tmp, fp);
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup error
      }
    }
    const st = safeStat(fp);
    if (st) {
      archiveCache.set(fp, { mtimeKey: `${st.mtimeMs}:${st.size}`, archive });
    }
    return true;
  } catch (err) {
    console.error("[token-monitor] Failed to persist usage archive:", err);
    return false;
  }
}

function stepEquals(a: ArchivedStep | undefined, b: RawUsageStep): boolean {
  if (!a) return false;
  return (
    a.stepIndex === b.stepIndex &&
    a.createdAt === b.createdAt &&
    a.model === b.model &&
    a.inputTokens === b.inputTokens &&
    a.outputTokens === b.outputTokens &&
    a.cacheReadTokens === b.cacheReadTokens &&
    a.cacheWriteTokensExact === b.cacheWriteTokensExact &&
    a.cacheWriteTokensEstimated === b.cacheWriteTokensEstimated
  );
}

function timingEquals(a: StepTiming | undefined, b: StepTiming): boolean {
  if (!a) return false;
  return (
    a.startMs === b.startMs &&
    a.firstTokenMs === b.firstTokenMs &&
    a.completedMs === b.completedMs
  );
}

export interface MergedDataset {
  steps: RawUsageStep[];
  titles: Map<string, string>;
  fallbackTitles: Map<string, string>;
  timings: Map<string, StepTiming>;
  liveConvKeys: Set<string>;
  archiveInfo: ArchiveInfo;
}

export function syncAndMergeArchive(
  dataDir: string,
  liveData: ScannedDataset,
  liveTimings: Map<string, StepTiming>,
  includeArchived: boolean,
): MergedDataset {
  const archive = loadArchive(dataDir);
  const nowIso = new Date().toISOString();

  // Group live steps by conversation key
  const liveStepsByConv = new Map<string, RawUsageStep[]>();
  for (const step of liveData.steps) {
    const convKey = `${step.source}:${step.conversationId}`;
    let list = liveStepsByConv.get(convKey);
    if (!list) {
      list = [];
      liveStepsByConv.set(convKey, list);
    }
    list.push(step);
  }

  let dirty = false;

  for (const [convKey, convSteps] of liveStepsByConv) {
    const first = convSteps[0];
    const dbTitle = liveData.titles.get(convKey) || "";
    const fbTitle = liveData.fallbackTitles.get(convKey) || "";
    let conv = archive.conversations[convKey];
    let convChanged = false;

    if (!conv) {
      conv = {
        id: first.conversationId,
        source: first.source,
        title: dbTitle || fbTitle,
        steps: {},
        timings: {},
        firstSeenAt: nowIso,
        lastUpdatedAt: nowIso,
      };
      archive.conversations[convKey] = conv;
      convChanged = true;
      dirty = true;
    } else if (dbTitle && conv.title !== dbTitle) {
      conv.title = dbTitle;
      convChanged = true;
      dirty = true;
    } else if (!conv.title && fbTitle) {
      conv.title = fbTitle;
      convChanged = true;
      dirty = true;
    }

    for (const step of convSteps) {
      const sk = String(step.stepIndex);
      if (!stepEquals(conv.steps[sk], step)) {
        conv.steps[sk] = {
          stepIndex: step.stepIndex,
          createdAt: step.createdAt,
          model: step.model,
          inputTokens: step.inputTokens,
          outputTokens: step.outputTokens,
          cacheReadTokens: step.cacheReadTokens,
          cacheWriteTokensExact: step.cacheWriteTokensExact,
          cacheWriteTokensEstimated: step.cacheWriteTokensEstimated,
        };
        convChanged = true;
        dirty = true;
      }

      const liveT = liveTimings.get(`${convKey}:${step.stepIndex}`);
      if (liveT && !timingEquals(conv.timings[sk], liveT)) {
        conv.timings[sk] = {
          startMs: liveT.startMs,
          firstTokenMs: liveT.firstTokenMs,
          completedMs: liveT.completedMs,
        };
        convChanged = true;
        dirty = true;
      }
    }

    if (convChanged) {
      conv.lastUpdatedAt = nowIso;
    }
  }

  // Also backfill titles for already-deleted archived conversations if conversation_summaries.db still has them
  for (const [convKey, conv] of Object.entries(archive.conversations)) {
    if (liveStepsByConv.has(convKey)) continue;
    const dbTitle = liveData.titles.get(convKey);
    if (dbTitle && !conv.title) {
      conv.title = dbTitle;
      conv.lastUpdatedAt = nowIso;
      dirty = true;
    }
  }

  if (dirty) {
    archive.updatedAt = nowIso;
    saveArchive(dataDir, archive);
  }

  const liveConvKeys = new Set<string>(liveStepsByConv.keys());
  const mergedSteps: RawUsageStep[] = [...liveData.steps];
  const mergedTitles = new Map<string, string>(liveData.titles);
  const mergedFallbackTitles = new Map<string, string>(liveData.fallbackTitles);
  const mergedTimings = new Map<string, StepTiming>(liveTimings);

  // Fill any missing live timings from archive (e.g. if Node < 22.5 reads archive built on Node 22.5+)
  for (const convKey of liveConvKeys) {
    const archivedConv = archive.conversations[convKey];
    if (!archivedConv) continue;
    for (const [sk, t] of Object.entries(archivedConv.timings)) {
      const fullKey = `${convKey}:${sk}`;
      if (!mergedTimings.has(fullKey)) {
        mergedTimings.set(fullKey, t);
      }
    }
  }

  let totalArchivedConversations = 0;
  let deletedArchivedConversations = 0;

  for (const [convKey, conv] of Object.entries(archive.conversations)) {
    const stepValues = Object.values(conv.steps);
    if (stepValues.length === 0) continue;
    totalArchivedConversations += 1;

    if (liveConvKeys.has(convKey)) continue;
    deletedArchivedConversations += 1;

    if (!includeArchived) continue;

    if (conv.title && !mergedTitles.has(convKey)) {
      mergedTitles.set(convKey, conv.title);
    }

    stepValues.sort((a, b) => a.stepIndex - b.stepIndex);
    for (const s of stepValues) {
      mergedSteps.push({
        conversationId: conv.id,
        source: conv.source,
        stepIndex: s.stepIndex,
        createdAt: s.createdAt,
        model: s.model,
        inputTokens: s.inputTokens,
        outputTokens: s.outputTokens,
        cacheReadTokens: s.cacheReadTokens,
        cacheWriteTokensExact: s.cacheWriteTokensExact,
        cacheWriteTokensEstimated: s.cacheWriteTokensEstimated,
      });
    }

    for (const [sk, t] of Object.entries(conv.timings)) {
      mergedTimings.set(`${convKey}:${sk}`, t);
    }
  }

  return {
    steps: mergedSteps,
    titles: mergedTitles,
    fallbackTitles: mergedFallbackTitles,
    timings: mergedTimings,
    liveConvKeys,
    archiveInfo: {
      totalArchivedConversations,
      deletedArchivedConversations,
      lastSyncedAt: archive.updatedAt || null,
    },
  };
}

export function deleteArchivedConversations(
  dataDir: string,
  liveConvKeys: Set<string>,
  options: { conversationKeys?: string[]; clearAllDeleted?: boolean },
): { deletedCount: number; remainingDeletedCount: number } {
  const archive = loadArchive(dataDir);
  let deletedCount = 0;

  if (options.clearAllDeleted) {
    for (const convKey of Object.keys(archive.conversations)) {
      if (!liveConvKeys.has(convKey)) {
        delete archive.conversations[convKey];
        deletedCount += 1;
      }
    }
  } else if (Array.isArray(options.conversationKeys)) {
    for (const rawKey of options.conversationKeys) {
      const key = rawKey.trim();
      if (!key) continue;
      // Only remove archived-only (deleted) entries; live conversations remain on disk
      if (!liveConvKeys.has(key) && archive.conversations[key]) {
        delete archive.conversations[key];
        deletedCount += 1;
      }
    }
  }

  if (deletedCount > 0) {
    archive.updatedAt = new Date().toISOString();
    saveArchive(dataDir, archive);
  }

  let remainingDeletedCount = 0;
  for (const [convKey, conv] of Object.entries(archive.conversations)) {
    if (!liveConvKeys.has(convKey) && Object.keys(conv.steps).length > 0) {
      remainingDeletedCount += 1;
    }
  }

  return { deletedCount, remainingDeletedCount };
}
