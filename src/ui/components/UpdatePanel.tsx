import React, { useCallback, useEffect, useRef, useState } from "react";
import type { UpdateStatusPayload } from "../../shared/types";

type CallTool = <T>(name: string, args?: Record<string, unknown>) => Promise<T>;

function formatDateTime(iso: string | null, timeZone: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return d.toLocaleString("zh-CN", { timeZone, hour12: false });
  } catch {
    return d.toLocaleString("zh-CN", { hour12: false });
  }
}

export function useUpdateChecker(connected: boolean, callTool: CallTool) {
  const [status, setStatus] = useState<UpdateStatusPayload | null>(null);
  const [checking, setChecking] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [toolError, setToolError] = useState<string | null>(null);
  const loadedRef = useRef(false);

  // 打开面板时只读缓存状态；仅当用户开启了每日自动检查且已超过 24 小时，服务端才会联网
  useEffect(() => {
    if (!connected || loadedRef.current) return;
    loadedRef.current = true;
    callTool<UpdateStatusPayload>("get_update_status", {})
      .then(setStatus)
      .catch(() => {});
  }, [connected, callTool]);

  const checkNow = useCallback(async () => {
    if (!connected) return;
    setChecking(true);
    setToolError(null);
    try {
      setStatus(await callTool<UpdateStatusPayload>("check_for_updates", {}));
    } catch (err) {
      setToolError(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  }, [connected, callTool]);

  const setAutoCheck = useCallback(
    async (enabled: boolean) => {
      if (!connected) return;
      setToggling(true);
      setToolError(null);
      try {
        await callTool<UpdateStatusPayload>("set_update_auto_check", { enabled });
        // 开启后若从未检查或已超过 24 小时，get_update_status 会立即执行一次自动检查
        if (enabled) setChecking(true);
        setStatus(await callTool<UpdateStatusPayload>("get_update_status", {}));
      } catch (err) {
        setToolError(err instanceof Error ? err.message : String(err));
      } finally {
        setToggling(false);
        setChecking(false);
      }
    },
    [connected, callTool],
  );

  return { status, checking, toggling, toolError, checkNow, setAutoCheck };
}

type Checker = ReturnType<typeof useUpdateChecker>;

interface UpdateButtonProps {
  checker: Checker;
  connected: boolean;
  timeZone: string;
  openLink: (url: string) => Promise<boolean>;
}

export const UpdateButton: React.FC<UpdateButtonProps> = ({
  checker,
  connected,
  timeZone,
  openLink,
}) => {
  const { status, checking, toggling, toolError, checkNow, setAutoCheck } = checker;
  const [open, setOpen] = useState(false);
  const [linkFailed, setLinkFailed] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const handleButton = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setLinkFailed(false);
    void checkNow();
  };

  const handleOpenRelease = async () => {
    if (!status) return;
    const ok = await openLink(status.releaseUrl);
    setLinkFailed(!ok);
  };

  const hasUpdate = status?.hasUpdate === true;
  const errorText = toolError ?? status?.lastError ?? null;

  let stateLine: React.ReactNode;
  if (checking) {
    stateLine = <span className="tm-muted">正在连接 GitHub 检查最新版本...</span>;
  } else if (errorText) {
    stateLine = <span className="tm-bad">检查失败：{errorText}</span>;
  } else if (!status?.latestVersion) {
    stateLine = <span className="tm-muted">尚未检查更新</span>;
  } else if (hasUpdate) {
    stateLine = <span className="tm-warn">发现新版本 v{status.latestVersion}</span>;
  } else {
    stateLine = <span className="tm-good">已是最新版本</span>;
  }

  return (
    <div className="tm-update-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`tm-btn ${hasUpdate ? "tm-btn-update" : ""}`}
        disabled={!connected}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="手动检查插件新版本（仅请求 GitHub Releases 公开接口）"
        onClick={handleButton}
      >
        {hasUpdate ? `● 新版本 v${status?.latestVersion}` : "⇪ 检查更新"}
      </button>

      {open && (
        <div className="tm-update-pop" role="dialog" aria-label="检查更新">
          <div className="tm-update-row">
            <span className="tm-update-label">当前版本</span>
            <span className="num">v{status?.currentVersion ?? "—"}</span>
          </div>
          <div className="tm-update-row">
            <span className="tm-update-label">最新版本</span>
            <span className="num">
              {status?.latestVersion ? `v${status.latestVersion}` : "—"}
              {status?.publishedAt ? (
                <span className="tm-muted">（{formatDateTime(status.publishedAt, timeZone).split(" ")[0]} 发布）</span>
              ) : null}
            </span>
          </div>
          <div className="tm-update-row">
            <span className="tm-update-label">上次检查</span>
            <span className="num">
              {formatDateTime(status?.lastCheckedAt ?? null, timeZone)}
              {status?.lastCheckTrigger ? (
                <span className="tm-muted">（{status.lastCheckTrigger === "manual" ? "手动" : "自动"}）</span>
              ) : null}
            </span>
          </div>

          <div className="tm-update-state">{stateLine}</div>

          {hasUpdate && !checking && (
            <div className="tm-update-hint">
              <div>
                Git 安装：在插件目录执行 <code>git pull</code>；ZIP 安装：下载新版压缩包覆盖安装。完成后在
                MCP Servers 中刷新或重启 Antigravity。
              </div>
              {linkFailed && (
                <div className="tm-update-url">
                  无法自动打开链接，请手动复制：<span className="tm-select-all">{status?.releaseUrl}</span>
                </div>
              )}
            </div>
          )}

          <div className="tm-update-actions">
            <button
              type="button"
              className="tm-btn tm-btn-primary"
              disabled={checking || !connected}
              onClick={() => {
                setLinkFailed(false);
                void checkNow();
              }}
            >
              {checking ? "检查中..." : "立即检查"}
            </button>
            {hasUpdate && (
              <button type="button" className="tm-btn" onClick={handleOpenRelease}>
                打开发布页
              </button>
            )}
          </div>

          <label className="tm-update-toggle">
            <input
              type="checkbox"
              checked={status?.autoCheckEnabled === true}
              disabled={toggling || !connected || !status}
              onChange={(e) => void setAutoCheck(e.target.checked)}
            />
            <span>每天自动检查一次（默认关闭）</span>
          </label>

          <div className="tm-muted tm-update-note">
            仅请求 GitHub Releases 公开接口获取版本号：不携带任何账号凭据、不上传本地数据、不自动下载或替换文件。
          </div>
        </div>
      )}
    </div>
  );
};

interface UpdateBannerProps {
  checker: Checker;
  openLink: (url: string) => Promise<boolean>;
}

export const UpdateBanner: React.FC<UpdateBannerProps> = ({ checker, openLink }) => {
  const { status } = checker;
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [linkFailed, setLinkFailed] = useState(false);

  if (!status?.hasUpdate || !status.latestVersion || dismissedVersion === status.latestVersion) {
    return null;
  }

  return (
    <div className="tm-banner-info" role="status">
      <span>
        Token Monitor 有新版本 <strong className="num">v{status.latestVersion}</strong>
        （当前 v{status.currentVersion}）
        {linkFailed && (
          <span className="tm-update-url">
            {" "}· 请手动打开：<span className="tm-select-all">{status.releaseUrl}</span>
          </span>
        )}
      </span>
      <span style={{ display: "inline-flex", gap: 6 }}>
        <button
          type="button"
          className="tm-btn tm-btn-sm"
          onClick={async () => setLinkFailed(!(await openLink(status.releaseUrl)))}
        >
          查看发布页
        </button>
        <button
          type="button"
          className="tm-btn tm-btn-sm"
          onClick={() => setDismissedVersion(status.latestVersion)}
        >
          暂不提醒
        </button>
      </span>
    </div>
  );
};
