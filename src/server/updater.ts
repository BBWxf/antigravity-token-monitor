import fs from "node:fs";
import path from "node:path";
import type { UpdateCheckTrigger, UpdateStatusPayload } from "../shared/types.js";

/**
 * 可选的联网检查更新模块。
 *
 * 安全边界：
 * - 默认不发起任何网络请求；仅在用户点击“检查更新”或主动开启“每日自动检查”后才会请求。
 * - 只请求 GitHub Releases 公开接口（不带任何凭据、不上传任何本地数据），只提示新版本，不自动下载或替换文件。
 * - 状态与开关只持久化到 ${PLUGIN_DATA}/update-check.json。
 */

declare const __TM_VERSION__: string;

export const CURRENT_VERSION: string =
  typeof __TM_VERSION__ === "string" && __TM_VERSION__ ? __TM_VERSION__ : "0.0.0";

const REPO_URL = "https://github.com/BBWxf/antigravity-token-monitor";
const RELEASES_PAGE_URL = `${REPO_URL}/releases`;
const DEFAULT_API_URL =
  "https://api.github.com/repos/BBWxf/antigravity-token-monitor/releases/latest";

/** 自动检查最小间隔：24 小时 */
export const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;

interface UpdateStateFile {
  autoCheckEnabled: boolean;
  lastCheckedAt: string | null;
  lastCheckTrigger: UpdateCheckTrigger | null;
  latestVersion: string | null;
  releaseName: string | null;
  publishedAt: string | null;
  releaseUrl: string | null;
  lastError: string | null;
}

const DEFAULT_STATE: UpdateStateFile = {
  autoCheckEnabled: false,
  lastCheckedAt: null,
  lastCheckTrigger: null,
  latestVersion: null,
  releaseName: null,
  publishedAt: null,
  releaseUrl: null,
  lastError: null,
};

function getStatePath(dataDir: string): string {
  return path.join(dataDir, "update-check.json");
}

function getApiUrl(): string {
  // 仅供 verify 脚本指向本机模拟服务，生产环境恒为 GitHub 官方接口
  return process.env.TOKEN_MONITOR_UPDATE_URL || DEFAULT_API_URL;
}

export function loadUpdateState(dataDir: string): UpdateStateFile {
  try {
    const fp = getStatePath(dataDir);
    if (!fs.existsSync(fp)) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return {
        ...DEFAULT_STATE,
        ...parsed,
        autoCheckEnabled: parsed.autoCheckEnabled === true,
      };
    }
  } catch (err) {
    console.error("[token-monitor] Failed to load update state:", err);
  }
  return { ...DEFAULT_STATE };
}

function saveUpdateState(dataDir: string, state: UpdateStateFile): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const fp = getStatePath(dataDir);
  const tmp = `${fp}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmp, fp);
}

/** 去掉 v 前缀与构建元数据，返回 [major, minor, patch] 与预发布标识 */
function parseVersion(raw: string): { nums: number[]; pre: string | null } | null {
  const cleaned = raw.trim().replace(/^v/i, "").split("+")[0];
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-(.+))?$/.exec(cleaned);
  if (!m) return null;
  return {
    nums: [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)],
    pre: m[4] ?? null,
  };
}

/** a > b 返回正数，a < b 返回负数，无法解析时返回 0 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i];
  }
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  return pa.pre.localeCompare(pb.pre, "en", { numeric: true });
}

function sanitizeReleaseUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  // 只允许打开本仓库的 GitHub 页面，防止被篡改的响应诱导打开任意链接
  return url.startsWith(`${REPO_URL}/`) ? url : null;
}

function toPayload(state: UpdateStateFile, checkedNow: boolean): UpdateStatusPayload {
  const hasUpdate =
    state.latestVersion !== null && compareVersions(state.latestVersion, CURRENT_VERSION) > 0;
  return {
    currentVersion: CURRENT_VERSION,
    autoCheckEnabled: state.autoCheckEnabled,
    lastCheckedAt: state.lastCheckedAt,
    lastCheckTrigger: state.lastCheckTrigger,
    latestVersion: state.latestVersion,
    releaseName: state.releaseName,
    publishedAt: state.publishedAt,
    releaseUrl: state.releaseUrl ?? RELEASES_PAGE_URL,
    hasUpdate,
    lastError: state.lastError,
    checkedNow,
  };
}

function describeHttpError(status: number, headers: Headers): string {
  if (status === 404) return "仓库暂无正式发布版本 (HTTP 404)";
  if (status === 403 || status === 429) {
    const remaining = headers.get("x-ratelimit-remaining");
    const reset = Number(headers.get("x-ratelimit-reset"));
    if (remaining === "0" && Number.isFinite(reset) && reset > 0) {
      const at = new Date(reset * 1000).toLocaleTimeString("zh-CN", { hour12: false });
      return `GitHub 接口请求次数已达上限，请在 ${at} 之后重试 (HTTP ${status})`;
    }
    return `GitHub 接口拒绝访问，可能触发了频率限制 (HTTP ${status})`;
  }
  return `GitHub 接口返回异常 (HTTP ${status})`;
}

interface LatestReleaseInfo {
  version: string;
  releaseName: string | null;
  publishedAt: string | null;
  releaseUrl: string | null;
}

async function fetchLatestRelease(): Promise<LatestReleaseInfo> {
  if (typeof fetch !== "function") {
    throw new Error("当前 Node.js 版本不支持 fetch，无法检查更新（需要 Node 18+）");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(getApiUrl(), {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": `antigravity-token-monitor/${CURRENT_VERSION}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(describeHttpError(res.status, res.headers));
    }
    const body = (await res.json()) as Record<string, unknown>;
    const tag = typeof body.tag_name === "string" ? body.tag_name : "";
    if (!parseVersion(tag)) {
      throw new Error(`无法识别的发布版本号：${tag || "(空)"}`);
    }
    return {
      version: tag.trim().replace(/^v/i, ""),
      releaseName: typeof body.name === "string" && body.name.trim() ? body.name.trim() : null,
      publishedAt: typeof body.published_at === "string" ? body.published_at : null,
      releaseUrl: sanitizeReleaseUrl(body.html_url),
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`连接 GitHub 超时（${REQUEST_TIMEOUT_MS / 1000} 秒），请检查网络或代理设置`);
    }
    if (err instanceof Error && /fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT/i.test(`${err.message} ${String((err as { cause?: unknown }).cause ?? "")}`)) {
      throw new Error("无法连接 GitHub，请检查网络、代理或防火墙设置");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

let inFlight: Promise<UpdateStatusPayload> | null = null;

/** 发起一次联网检查（并发调用会复用同一个请求） */
export function checkForUpdates(
  dataDir: string,
  trigger: UpdateCheckTrigger,
): Promise<UpdateStatusPayload> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const nowIso = new Date().toISOString();
    try {
      const info = await fetchLatestRelease();
      const next: UpdateStateFile = {
        ...loadUpdateState(dataDir),
        lastCheckedAt: nowIso,
        lastCheckTrigger: trigger,
        latestVersion: info.version,
        releaseName: info.releaseName,
        publishedAt: info.publishedAt,
        releaseUrl: info.releaseUrl,
        lastError: null,
      };
      saveUpdateState(dataDir, next);
      return toPayload(next, true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[token-monitor] Update check (${trigger}) failed: ${message}`);
      const next: UpdateStateFile = {
        ...loadUpdateState(dataDir),
        lastCheckedAt: nowIso,
        lastCheckTrigger: trigger,
        lastError: message,
      };
      try {
        saveUpdateState(dataDir, next);
      } catch (saveErr) {
        console.error("[token-monitor] Failed to save update state:", saveErr);
      }
      return toPayload(next, true);
    }
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

function isAutoCheckDue(state: UpdateStateFile): boolean {
  if (!state.autoCheckEnabled) return false;
  if (!state.lastCheckedAt) return true;
  const last = Date.parse(state.lastCheckedAt);
  if (!Number.isFinite(last)) return true;
  return Date.now() - last >= AUTO_CHECK_INTERVAL_MS;
}

/** 读取当前状态；仅在开启自动检查且距上次检查超过 24 小时时才联网 */
export async function getUpdateStatus(dataDir: string): Promise<UpdateStatusPayload> {
  const state = loadUpdateState(dataDir);
  if (isAutoCheckDue(state)) {
    return checkForUpdates(dataDir, "auto");
  }
  return toPayload(state, false);
}

/** 后台定时调用：满足条件才联网，失败静默 */
export async function runAutoCheckIfDue(dataDir: string): Promise<void> {
  try {
    if (isAutoCheckDue(loadUpdateState(dataDir))) {
      await checkForUpdates(dataDir, "auto");
    }
  } catch (err) {
    console.error("[token-monitor] Auto update check warning:", err);
  }
}

export function setAutoCheckEnabled(dataDir: string, enabled: boolean): UpdateStatusPayload {
  const next: UpdateStateFile = { ...loadUpdateState(dataDir), autoCheckEnabled: enabled };
  saveUpdateState(dataDir, next);
  return toPayload(next, false);
}
