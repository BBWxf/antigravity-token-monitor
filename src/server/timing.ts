import fs from "node:fs";
import path from "node:path";
import type { SourceKind } from "../shared/types.js";
import { getSqlite, type SqliteDatabaseLike } from "./scanner.js";

export interface StepTiming {
  startMs: number;
  firstTokenMs: number;
  completedMs: number;
}

interface CachedDbTimings {
  mtimeKey: string;
  timings: Map<number, StepTiming>;
}

const timingCache = new Map<string, CachedDbTimings>();

function safeStat(fp: string): fs.Stats | null {
  try {
    return fs.statSync(fp);
  } catch {
    return null;
  }
}

function readVarint(buf: Uint8Array, pos: number): { value: number; next: number } | null {
  let value = 0;
  let shift = 0;
  let i = pos;
  while (i < buf.length) {
    const byte = buf[i];
    i += 1;
    // Use multiplication instead of bitwise shift because JS bitwise ops truncate to 32 bits
    value += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) {
      return { value, next: i };
    }
    shift += 7;
    if (shift > 63) return null;
  }
  return null;
}

function parseTopLevel(
  buf: Uint8Array,
  wantedFields: Set<number>,
): Map<number, Uint8Array | number> | null {
  const result = new Map<number, Uint8Array | number>();
  let pos = 0;

  while (pos < buf.length) {
    const tagRes = readVarint(buf, pos);
    if (!tagRes) return null;
    pos = tagRes.next;

    const fieldNum = Math.floor(tagRes.value / 8);
    const wireType = tagRes.value % 8;
    if (fieldNum <= 0) return null;

    if (wireType === 0) {
      const valRes = readVarint(buf, pos);
      if (!valRes) return null;
      pos = valRes.next;
      if (wantedFields.has(fieldNum) && !result.has(fieldNum)) {
        result.set(fieldNum, valRes.value);
      }
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) return null;
      pos += 8;
    } else if (wireType === 2) {
      const lenRes = readVarint(buf, pos);
      if (!lenRes) return null;
      pos = lenRes.next;
      const len = lenRes.value;
      if (len < 0 || pos + len > buf.length) return null;
      if (wantedFields.has(fieldNum) && !result.has(fieldNum)) {
        result.set(fieldNum, buf.subarray(pos, pos + len));
      }
      pos += len;
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) return null;
      pos += 4;
    } else {
      // Unsupported wire types (3, 4, 6, 7)
      return null;
    }
  }

  return result;
}

const TS_FIELDS = new Set([1, 2]);
const STEP_FIELDS = new Set([1, 6, 7, 8, 9]);

function tsToMs(sub: Uint8Array | number | undefined): number | null {
  if (!(sub instanceof Uint8Array)) return null;
  const parsed = parseTopLevel(sub, TS_FIELDS);
  if (!parsed) return null;
  const secRaw = parsed.get(1);
  if (typeof secRaw !== "number" || !Number.isFinite(secRaw)) return null;
  const nanosRaw = parsed.get(2);
  const nanos = typeof nanosRaw === "number" && Number.isFinite(nanosRaw) ? nanosRaw : 0;
  return secRaw * 1000 + nanos / 1e6;
}

function parseStepTimingMetadata(raw: unknown): StepTiming | null {
  let buf: Uint8Array | null = null;
  if (raw instanceof Uint8Array) {
    buf = raw;
  } else if (Buffer.isBuffer(raw)) {
    buf = raw;
  } else if (raw instanceof ArrayBuffer) {
    buf = new Uint8Array(raw);
  }
  if (!buf || buf.length === 0) return null;

  const fields = parseTopLevel(buf, STEP_FIELDS);
  if (!fields) return null;

  // Require field 9 (LLM usage submessage) to exclude tool/other steps that also have 1/6/7
  if (!fields.has(9)) return null;

  const startMs = tsToMs(fields.get(1));
  const firstTokenMs = tsToMs(fields.get(6));
  const completedMs = tsToMs(fields.get(7)) ?? tsToMs(fields.get(8));

  if (startMs === null || firstTokenMs === null || completedMs === null) {
    return null;
  }

  const ttft = firstTokenMs - startMs;
  const total = completedMs - startMs;
  if (
    !Number.isFinite(ttft) ||
    !Number.isFinite(total) ||
    ttft < 0 ||
    total < ttft ||
    total > 3_600_000
  ) {
    return null;
  }

  return { startMs, firstTokenMs, completedMs };
}

export function loadConversationTimings(dbPath: string): Map<number, StepTiming> | null {
  const sqlite = getSqlite();
  if (!sqlite) return null;

  const dbStat = safeStat(dbPath);
  if (!dbStat || !dbStat.isFile()) return null;

  const walStat = safeStat(`${dbPath}-wal`);
  const mtimeKey = `${dbStat.mtimeMs}:${dbStat.size}:${walStat?.mtimeMs ?? 0}:${walStat?.size ?? 0}`;
  const cached = timingCache.get(dbPath);
  if (cached && cached.mtimeKey === mtimeKey) {
    return cached.timings;
  }

  const timings = new Map<number, StepTiming>();
  let db: SqliteDatabaseLike | null = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare("SELECT idx, metadata FROM steps WHERE metadata IS NOT NULL")
      .all();
    for (const row of rows) {
      const idx = typeof row.idx === "number" && Number.isFinite(row.idx) ? row.idx : null;
      if (idx === null) continue;
      const timing = parseStepTimingMetadata(row.metadata);
      if (timing) {
        timings.set(idx, timing);
      }
    }
    timingCache.set(dbPath, { mtimeKey, timings });
    return timings;
  } catch (err) {
    console.error(`[token-monitor] Read-only timing DB warning (${dbPath}):`, err);
    return cached ? cached.timings : timings;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
  }
}

export function scanAllTimings(geminiDir: string): {
  available: boolean;
  map: Map<string, StepTiming>;
} {
  const available = getSqlite() !== null;
  const map = new Map<string, StepTiming>();
  if (!available) {
    return { available: false, map };
  }

  const roots: Array<{ source: SourceKind; dir: string }> = [
    { source: "app", dir: path.join(geminiDir, "antigravity", "conversations") },
    { source: "cli", dir: path.join(geminiDir, "antigravity-cli", "conversations") },
  ];

  for (const root of roots) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".db")) continue;
      const convId = entry.name.slice(0, -3);
      if (!convId) continue;
      const dbPath = path.join(root.dir, entry.name);
      const dbTimings = loadConversationTimings(dbPath);
      if (!dbTimings) continue;
      for (const [idx, timing] of dbTimings) {
        map.set(`${root.source}:${convId}:${idx}`, timing);
      }
    }
  }

  return { available: true, map };
}
