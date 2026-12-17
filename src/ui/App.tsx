import React, { useCallback, useEffect, useRef, useState } from "react";
import type {
  CacheWriteMode,
  CacheWriteTtl,
  DashboardPayload,
  ModelPrice,
  PerfSortKey,
  PerformancePayload,
  PricingConfigPayload,
  SortDir,
  SourceFilter,
} from "../shared/types";
import {
  formatCompactTokens,
  formatExactTokens,
  formatPercent,
  formatUsd,
  getMonthStartYmd,
  getTodayYmd,
  shiftYmd,
} from "./format";
import { useMcpApp } from "./useMcpApp";
import { TrendChart } from "./components/TrendChart";
import { BillingPanel } from "./components/BillingPanel";
import { SessionsPanel } from "./components/SessionsPanel";
import { PerformancePanel } from "./components/PerformancePanel";
import { UpdateBanner, UpdateButton, useUpdateChecker } from "./components/UpdatePanel";

type TabId = "overview" | "billing" | "sessions" | "performance";
type DatePreset = "today" | "7d" | "30d" | "month" | "all" | "custom";

export const App: React.FC = () => {
  const {
    connected,
    hostTimeZone,
    initialDashboard,
    initialPricing,
    loadingFromHost,
    error: hostError,
    callTool,
    openLink,
  } = useMcpApp();

  const updateChecker = useUpdateChecker(connected, callTool);

  const [tab, setTab] = useState<TabId>("overview");
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [pricing, setPricing] = useState<PricingConfigPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);

  const [source, setSource] = useState<SourceFilter>("all");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [modelFilter, setModelFilter] = useState<string>("all");
  const [includeArchived, setIncludeArchived] = useState<boolean>(true);
  const [cacheWriteMode, setCacheWriteMode] = useState<CacheWriteMode>("exact");
  const [cacheWriteTtl, setCacheWriteTtl] = useState<CacheWriteTtl>("5m");

  const [perf, setPerf] = useState<PerformancePayload | null>(null);
  const [perfBusy, setPerfBusy] = useState(false);
  const [perfError, setPerfError] = useState<string | null>(null);
  const [perfSortBy, setPerfSortBy] = useState<PerfSortKey>("time");
  const [perfSortDir, setPerfSortDir] = useState<SortDir>("desc");

  const hydratedInitial = useRef(false);

  useEffect(() => {
    if (initialDashboard && !hydratedInitial.current) {
      hydratedInitial.current = true;
      setDashboard(initialDashboard);
      setSource(initialDashboard.filters.source);
      setStartDate(initialDashboard.filters.startDate ?? "");
      setEndDate(initialDashboard.filters.endDate ?? "");
      setCacheWriteMode(initialDashboard.filters.cacheWriteMode);
      setCacheWriteTtl(initialDashboard.filters.cacheWriteTtl);
      setModelFilter(initialDashboard.filters.modelFilter ?? "all");
      setIncludeArchived(initialDashboard.filters.includeArchived !== false);
    }
  }, [initialDashboard]);

  useEffect(() => {
    if (initialPricing) {
      setPricing(initialPricing);
    }
  }, [initialPricing]);

  const fetchDashboard = useCallback(
    async (overrides?: {
      source?: SourceFilter;
      startDate?: string;
      endDate?: string;
      modelFilter?: string;
      includeArchived?: boolean;
      cacheWriteMode?: CacheWriteMode;
      cacheWriteTtl?: CacheWriteTtl;
    }) => {
      if (!connected) return;
      setBusy(true);
      setQueryError(null);
      const s = overrides?.source ?? source;
      const sd = overrides?.startDate !== undefined ? overrides.startDate : startDate;
      const ed = overrides?.endDate !== undefined ? overrides.endDate : endDate;
      const mf = overrides?.modelFilter !== undefined ? overrides.modelFilter : modelFilter;
      const ia =
        overrides?.includeArchived !== undefined ? overrides.includeArchived : includeArchived;
      const cwm = overrides?.cacheWriteMode ?? cacheWriteMode;
      const cwt = overrides?.cacheWriteTtl ?? cacheWriteTtl;

      try {
        const res = await callTool<DashboardPayload>("query_token_usage", {
          source: s,
          startDate: sd || undefined,
          endDate: ed || undefined,
          modelFilter: mf !== "all" ? mf : undefined,
          includeArchived: ia,
          cacheWriteMode: cwm,
          cacheWriteTtl: cwt,
          timeZone: hostTimeZone,
        });
        if (mf !== "all" && !res.availableModels.includes(mf)) {
          setModelFilter("all");
          const resetRes = await callTool<DashboardPayload>("query_token_usage", {
            source: s,
            startDate: sd || undefined,
            endDate: ed || undefined,
            includeArchived: ia,
            cacheWriteMode: cwm,
            cacheWriteTtl: cwt,
            timeZone: hostTimeZone,
          });
          setDashboard(resetRes);
        } else {
          setDashboard(res);
        }
      } catch (err) {
        setQueryError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [
      connected,
      source,
      startDate,
      endDate,
      modelFilter,
      includeArchived,
      cacheWriteMode,
      cacheWriteTtl,
      hostTimeZone,
      callTool,
    ],
  );

  // Fallback initial fetch if host connected without delivering toolresult immediately
  useEffect(() => {
    if (!connected) return;
    const timer = setTimeout(() => {
      if (!hydratedInitial.current) {
        fetchDashboard();
        callTool<PricingConfigPayload>("get_pricing_config", {})
          .then(setPricing)
          .catch(() => {});
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [connected, fetchDashboard, callTool]);

  const fetchPerformance = useCallback(async () => {
    if (!connected) return;
    setPerfBusy(true);
    setPerfError(null);
    try {
      const res = await callTool<PerformancePayload>("query_request_performance", {
        source,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        modelFilter: modelFilter !== "all" ? modelFilter : undefined,
        includeArchived,
        timeZone: hostTimeZone,
        sortBy: perfSortBy,
        sortDir: perfSortDir,
        limit: 300,
      });
      setPerf(res);
    } catch (err) {
      setPerfError(err instanceof Error ? err.message : String(err));
    } finally {
      setPerfBusy(false);
    }
  }, [
    connected,
    source,
    startDate,
    endDate,
    modelFilter,
    includeArchived,
    hostTimeZone,
    perfSortBy,
    perfSortDir,
    callTool,
  ]);

  const fetchPerfRef = useRef(fetchPerformance);
  fetchPerfRef.current = fetchPerformance;

  useEffect(() => {
    if (connected && tab === "performance") {
      fetchPerfRef.current();
    }
  }, [connected, tab, dashboard?.generatedAt, perfSortBy, perfSortDir]);

  const handlePerfSort = (key: PerfSortKey) => {
    if (perfSortBy === key) {
      setPerfSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setPerfSortBy(key);
      setPerfSortDir("desc");
    }
  };

  const applyDatePreset = (preset: DatePreset) => {
    const today = getTodayYmd(hostTimeZone);
    let nextStart = "";
    let nextEnd = "";
    if (preset === "today") {
      nextStart = today;
      nextEnd = today;
    } else if (preset === "7d") {
      nextStart = shiftYmd(today, -6);
      nextEnd = today;
    } else if (preset === "30d") {
      nextStart = shiftYmd(today, -29);
      nextEnd = today;
    } else if (preset === "month") {
      nextStart = getMonthStartYmd(today);
      nextEnd = today;
    }
    setDatePreset(preset);
    setStartDate(nextStart);
    setEndDate(nextEnd);
    fetchDashboard({ startDate: nextStart, endDate: nextEnd });
  };

  const handleSaveOverrides = async (overrides: ModelPrice[]) => {
    const updated = await callTool<PricingConfigPayload>("save_pricing_overrides", {
      overrides,
    });
    setPricing(updated);
    await fetchDashboard();
  };

  const handleResetOverride = async (modelKey?: string) => {
    const updated = await callTool<PricingConfigPayload>("reset_pricing_overrides", {
      modelKey,
    });
    setPricing(updated);
    await fetchDashboard();
  };

  const handleDeleteArchived = async (options: {
    conversationKeys?: string[];
    clearAllDeleted?: boolean;
  }) => {
    await callTool("delete_archived_conversations", options);
    await fetchDashboard();
  };

  const error = hostError || queryError;
  const totals = dashboard?.totals;

  const ratioParts = totals
    ? (() => {
        const sum =
          totals.billableInputTokens +
          totals.cacheReadTokens +
          totals.cacheWriteTokens +
          totals.outputTokens;
        if (sum <= 0) {
          return { inPct: 0, crPct: 0, cwPct: 0, outPct: 0 };
        }
        return {
          inPct: (totals.billableInputTokens / sum) * 100,
          crPct: (totals.cacheReadTokens / sum) * 100,
          cwPct: (totals.cacheWriteTokens / sum) * 100,
          outPct: (totals.outputTokens / sum) * 100,
        };
      })()
    : { inPct: 0, crPct: 0, cwPct: 0, outPct: 0 };

  return (
    <div className="tm-shell">
      <header className="tm-header">
        <div className="tm-title-group">
          <h1 className="tm-title">Antigravity Token Monitor</h1>
          <span
            className="tm-badge-safe"
            title="仅只读本地日志与数据库，后台增量归档至插件数据目录，删对话不丢记录；除用户主动检查更新外不发起任何网络请求"
          >
            ● 本地只读 · 自动归档
          </span>
        </div>

        <div className="tm-controls-right">
          <div className="tm-seg" role="group" aria-label="数据来源筛选">
            {(
              [
                { id: "all", label: "全部" },
                { id: "app", label: "App" },
                { id: "cli", label: "CLI" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                className={source === item.id ? "active" : ""}
                onClick={() => {
                  setSource(item.id);
                  fetchDashboard({ source: item.id });
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="tm-btn"
            disabled={busy || !connected}
            onClick={() => fetchDashboard()}
          >
            {busy ? "刷新中..." : "↻ 刷新"}
          </button>

          <UpdateButton
            checker={updateChecker}
            connected={connected}
            timeZone={hostTimeZone}
            openLink={openLink}
          />
        </div>
      </header>

      <UpdateBanner checker={updateChecker} openLink={openLink} />

      <section className="tm-filter-bar">
        <div className="tm-filter-row">
          {(
            [
              { id: "today", label: "今日" },
              { id: "7d", label: "近 7 天" },
              { id: "30d", label: "近 30 天" },
              { id: "month", label: "本月" },
              { id: "all", label: "全部" },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              className={`tm-chip ${datePreset === p.id ? "active" : ""}`}
              onClick={() => applyDatePreset(p.id)}
            >
              {p.label}
            </button>
          ))}

          <input
            type="date"
            className="tm-date-input"
            aria-label="开始日期"
            value={startDate}
            min={dashboard?.availableDateRange.minDate ?? undefined}
            max={endDate || dashboard?.availableDateRange.maxDate || undefined}
            onChange={(e) => {
              const val = e.target.value;
              setDatePreset("custom");
              setStartDate(val);
              fetchDashboard({ startDate: val });
            }}
          />
          <span className="tm-muted">至</span>
          <input
            type="date"
            className="tm-date-input"
            aria-label="结束日期"
            value={endDate}
            min={startDate || dashboard?.availableDateRange.minDate || undefined}
            max={dashboard?.availableDateRange.maxDate ?? undefined}
            onChange={(e) => {
              const val = e.target.value;
              setDatePreset("custom");
              setEndDate(val);
              fetchDashboard({ endDate: val });
            }}
          />
        </div>

        <div className="tm-filter-row">
          <select
            className="tm-select"
            aria-label="模型筛选"
            value={modelFilter}
            onChange={(e) => {
              const val = e.target.value;
              setModelFilter(val);
              fetchDashboard({ modelFilter: val });
            }}
          >
            <option value="all">全部模型</option>
            {(dashboard?.availableModels ?? []).map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          {((dashboard?.archiveInfo.deletedArchivedConversations ?? 0) > 0 || !includeArchived) && (
            <div
              className="tm-seg"
              role="group"
              aria-label="已删除会话归档筛选"
              title="控制是否将已从 Antigravity 删除但已归档保存的历史会话计入统计"
            >
              <button
                type="button"
                className={includeArchived ? "active" : ""}
                onClick={() => {
                  setIncludeArchived(true);
                  fetchDashboard({ includeArchived: true });
                }}
              >
                含已删归档 ({dashboard?.archiveInfo.deletedArchivedConversations ?? 0})
              </button>
              <button
                type="button"
                className={!includeArchived ? "active" : ""}
                onClick={() => {
                  setIncludeArchived(false);
                  fetchDashboard({ includeArchived: false });
                }}
              >
                仅现存
              </button>
            </div>
          )}

          <div className="tm-seg" title="本地日志未单独保存 Claude 缓存写入量；精确模式显示 N/A，估算模式按同会话缓存读取正向增量推算">
            <button
              type="button"
              className={cacheWriteMode === "exact" ? "active" : ""}
              onClick={() => {
                setCacheWriteMode("exact");
                fetchDashboard({ cacheWriteMode: "exact" });
              }}
            >
              精确模式
            </button>
            <button
              type="button"
              className={cacheWriteMode === "estimated" ? "active" : ""}
              onClick={() => {
                setCacheWriteMode("estimated");
                fetchDashboard({ cacheWriteMode: "estimated" });
              }}
            >
              估算模式 (Claude)
            </button>
          </div>

          {cacheWriteMode === "estimated" && (
            <select
              className="tm-select"
              aria-label="缓存写入 TTL"
              value={cacheWriteTtl}
              onChange={(e) => {
                const val = e.target.value as CacheWriteTtl;
                setCacheWriteTtl(val);
                fetchDashboard({ cacheWriteTtl: val });
              }}
            >
              <option value="5m">5m (1.25×)</option>
              <option value="1h">1h (2×)</option>
            </select>
          )}
        </div>
      </section>

      {error && <div className="tm-banner-error">加载异常：{error}</div>}

      <nav className="tm-tabs" aria-label="功能视图切换">
        <button
          type="button"
          className={`tm-tab ${tab === "overview" ? "active" : ""}`}
          onClick={() => setTab("overview")}
        >
          总览
        </button>
        <button
          type="button"
          className={`tm-tab ${tab === "billing" ? "active" : ""}`}
          onClick={() => setTab("billing")}
        >
          计费面板 (USD)
        </button>
        <button
          type="button"
          className={`tm-tab ${tab === "sessions" ? "active" : ""}`}
          onClick={() => setTab("sessions")}
        >
          会话明细 ({dashboard?.totalConversationCount ?? 0})
        </button>
        <button
          type="button"
          className={`tm-tab ${tab === "performance" ? "active" : ""}`}
          onClick={() => setTab("performance")}
        >
          请求性能
        </button>
      </nav>

      {!dashboard ? (
        <div className="tm-card tm-empty">
          {loadingFromHost ? "正在扫描本地 Antigravity App 与 CLI 用量数据..." : "等待数据加载..."}
        </div>
      ) : (
        <>
          {tab === "overview" && totals && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {totals.unpricedModels.length > 0 && (
                <div className="tm-banner-warn">
                  <span>
                    检测到未定价模型：{totals.unpricedModels.join(", ")}
                  </span>
                  <button
                    type="button"
                    className="tm-btn"
                    onClick={() => setTab("billing")}
                  >
                    前往计费面板配置
                  </button>
                </div>
              )}

              <div className="tm-kpi-grid">
                <div className="tm-card">
                  <div className="tm-kpi-label">总 Token 消耗</div>
                  <div className="tm-kpi-value num" title={formatExactTokens(totals.totalTokens)}>
                    {formatCompactTokens(totals.totalTokens)}
                  </div>
                  <div className="tm-kpi-sub num">
                    {formatExactTokens(totals.totalTokens)} · {totals.requests} 次调用 ·{" "}
                    {totals.conversations} 个会话
                  </div>
                </div>

                <div className="tm-card">
                  <div className="tm-kpi-label">官方 API 等额费用</div>
                  <div className="tm-kpi-value num" style={{ color: "var(--tm-accent)" }}>
                    {formatUsd(totals.totalCostUsd)}
                  </div>
                  <div className="tm-kpi-sub num">
                    缓存读取已省 {formatUsd(totals.cacheSavingsUsd)}
                  </div>
                </div>

                <div className="tm-card">
                  <div className="tm-kpi-label">
                    <span>输入 (Input)</span>
                    <span className="tm-dot" style={{ background: "var(--tm-input)" }} />
                  </div>
                  <div
                    className="tm-kpi-value num"
                    title={formatExactTokens(totals.billableInputTokens)}
                  >
                    {formatCompactTokens(totals.billableInputTokens)}
                  </div>
                  <div className="tm-kpi-sub num">
                    {formatExactTokens(totals.billableInputTokens)} · {formatUsd(totals.inputCostUsd)}
                  </div>
                </div>

                <div className="tm-card">
                  <div className="tm-kpi-label">
                    <span>输出 (含 Thinking)</span>
                    <span className="tm-dot" style={{ background: "var(--tm-output)" }} />
                  </div>
                  <div className="tm-kpi-value num" title={formatExactTokens(totals.outputTokens)}>
                    {formatCompactTokens(totals.outputTokens)}
                  </div>
                  <div className="tm-kpi-sub num">
                    {formatExactTokens(totals.outputTokens)} · {formatUsd(totals.outputCostUsd)}
                  </div>
                </div>

                <div className="tm-card">
                  <div className="tm-kpi-label">
                    <span>缓存读取 (Cache Read)</span>
                    <span className="tm-dot" style={{ background: "var(--tm-cache-read)" }} />
                  </div>
                  <div
                    className="tm-kpi-value num"
                    title={formatExactTokens(totals.cacheReadTokens)}
                  >
                    {formatCompactTokens(totals.cacheReadTokens)}
                  </div>
                  <div className="tm-kpi-sub num">
                    命中率 {formatPercent(totals.cacheHitRate)} · {formatUsd(totals.cacheReadCostUsd)}
                  </div>
                </div>

                <div className="tm-card">
                  <div className="tm-kpi-label">
                    <span>
                      缓存写入 {totals.cacheWriteIsEstimated ? "(估算)" : ""}
                    </span>
                    <span className="tm-dot" style={{ background: "var(--tm-cache-write)" }} />
                  </div>
                  <div className="tm-kpi-value num">
                    {cacheWriteMode === "estimated" || totals.cacheWriteTokens > 0
                      ? formatCompactTokens(totals.cacheWriteTokens)
                      : "N/A"}
                  </div>
                  <div className="tm-kpi-sub num">
                    {cacheWriteMode === "estimated" || totals.cacheWriteTokens > 0
                      ? `${formatExactTokens(totals.cacheWriteTokens)} · ${formatUsd(totals.cacheWriteCostUsd)}`
                      : "本地未单列；可右上切换估算"}
                  </div>
                </div>
              </div>

              <div className="tm-card">
                <div className="tm-section-header" style={{ marginBottom: 4 }}>
                  <h3 className="tm-section-title">Token 构成比例</h3>
                  <span className="tm-muted num">
                    App {totals.appConversations} 会话 / CLI {totals.cliConversations} 会话
                    {totals.archivedConversations > 0
                      ? `（含 ${totals.archivedConversations} 已删归档）`
                      : ""}{" "}
                    · 时区 {dashboard.timeZone}
                  </span>
                </div>
                <div className="tm-ratio-bar">
                  <div
                    style={{ width: `${ratioParts.crPct}%`, background: "var(--tm-cache-read)" }}
                    title={`缓存读取 ${ratioParts.crPct.toFixed(1)}%`}
                  />
                  <div
                    style={{ width: `${ratioParts.inPct}%`, background: "var(--tm-input)" }}
                    title={`普通输入 ${ratioParts.inPct.toFixed(1)}%`}
                  />
                  <div
                    style={{ width: `${ratioParts.cwPct}%`, background: "var(--tm-cache-write)" }}
                    title={`缓存写入 ${ratioParts.cwPct.toFixed(1)}%`}
                  />
                  <div
                    style={{ width: `${ratioParts.outPct}%`, background: "var(--tm-output)" }}
                    title={`输出含思考 ${ratioParts.outPct.toFixed(1)}%`}
                  />
                </div>
                <div className="tm-legend num">
                  <span className="tm-legend-item">
                    <span className="tm-dot" style={{ background: "var(--tm-cache-read)" }} />
                    缓存读取 {ratioParts.crPct.toFixed(1)}%
                  </span>
                  <span className="tm-legend-item">
                    <span className="tm-dot" style={{ background: "var(--tm-input)" }} />
                    普通输入 {ratioParts.inPct.toFixed(1)}%
                  </span>
                  <span className="tm-legend-item">
                    <span className="tm-dot" style={{ background: "var(--tm-cache-write)" }} />
                    缓存写入 {ratioParts.cwPct.toFixed(1)}%
                  </span>
                  <span className="tm-legend-item">
                    <span className="tm-dot" style={{ background: "var(--tm-output)" }} />
                    输出含思考 {ratioParts.outPct.toFixed(1)}%
                  </span>
                </div>
              </div>

              <TrendChart
                daily={dashboard.daily}
                cacheWriteEstimated={
                  cacheWriteMode === "estimated" || totals.cacheWriteTokens > 0
                }
              />
            </div>
          )}

          {tab === "billing" && (
            <BillingPanel
              dashboard={dashboard}
              pricing={pricing}
              cacheWriteMode={cacheWriteMode}
              onSaveOverrides={handleSaveOverrides}
              onResetOverride={handleResetOverride}
            />
          )}

          {tab === "sessions" && (
            <SessionsPanel
              conversations={dashboard.conversations}
              totalConversationCount={dashboard.totalConversationCount}
              deletedArchivedCount={dashboard.archiveInfo.deletedArchivedConversations}
              timeZone={dashboard.timeZone}
              cacheWriteMode={cacheWriteMode}
              onDeleteArchived={handleDeleteArchived}
            />
          )}

          {tab === "performance" && (
            <PerformancePanel
              perf={perf}
              busy={perfBusy}
              error={perfError}
              timeZone={dashboard.timeZone}
              sortBy={perfSortBy}
              sortDir={perfSortDir}
              onSort={handlePerfSort}
            />
          )}
        </>
      )}
    </div>
  );
};
