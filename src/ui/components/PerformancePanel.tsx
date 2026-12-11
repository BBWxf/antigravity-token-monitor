import React, { useState } from "react";
import type {
  PerfSortKey,
  PerformancePayload,
  SortDir,
} from "../../shared/types";
import {
  escapeCsvCell,
  formatCompactTokens,
  formatExactTokens,
  formatLocalDateTimeSec,
  formatSeconds,
  formatTps,
  latencyClass,
  speedClass,
} from "../format";

interface PerformancePanelProps {
  perf: PerformancePayload | null;
  busy: boolean;
  error: string | null;
  timeZone: string;
  sortBy: PerfSortKey;
  sortDir: SortDir;
  onSort: (key: PerfSortKey) => void;
}

export const PerformancePanel: React.FC<PerformancePanelProps> = ({
  perf,
  busy,
  error,
  timeZone,
  sortBy,
  sortDir,
  onSort,
}) => {
  const [copied, setCopied] = useState(false);

  if (!perf) {
    if (error) {
      return <div className="tm-banner-error">加载请求性能失败：{error}</div>;
    }
    return <div className="tm-card tm-empty">正在读取本地请求计时数据...</div>;
  }

  const { summary, byModel, requests, timingAvailable, unavailableReason, totalMatched } = perf;

  const sortArrow = (key: PerfSortKey) => {
    if (sortBy !== key) return "";
    return sortDir === "asc" ? " ▲" : " ▼";
  };

  const exportCsv = async () => {
    const headers = [
      "StartedAt",
      "Source",
      "Status",
      "ConversationID",
      "ConversationTitle",
      "StepIndex",
      "Model",
      "InputTokens",
      "CacheReadTokens",
      "OutputTokens",
      "TTFT_ms",
      "Total_ms",
      "Generation_ms",
      "TokensPerSec",
    ];
    const lines = [headers.join(",")];
    for (const r of requests) {
      lines.push(
        [
          r.startedAt,
          r.source,
          r.isArchived ? "archived" : "active",
          r.conversationId,
          r.conversationTitle,
          r.stepIndex,
          r.model,
          r.inputTokens,
          r.cacheReadTokens,
          r.outputTokens,
          r.ttftMs.toFixed(1),
          r.totalMs.toFixed(1),
          r.generationMs.toFixed(1),
          r.tokensPerSec === null ? "" : r.tokensPerSec.toFixed(2),
        ]
          .map(escapeCsvCell)
          .join(","),
      );
    }
    const csv = "\uFEFF" + lines.join("\r\n");

    try {
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `antigravity-request-performance-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      await navigator.clipboard?.writeText(csv);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {error && <div className="tm-banner-error">加载请求性能异常：{error}</div>}

      {!timingAvailable && unavailableReason && (
        <div className="tm-banner-warn">
          <span>{unavailableReason}</span>
        </div>
      )}

      <div className="tm-kpi-grid">
        <div className="tm-card">
          <div className="tm-kpi-label">首字/首包延时 (TTFT)</div>
          <div className="tm-kpi-value num">{formatSeconds(summary.ttftMs.avg)}</div>
          <div className="tm-kpi-sub num">
            P50 {formatSeconds(summary.ttftMs.p50)} · P90 {formatSeconds(summary.ttftMs.p90)}
          </div>
        </div>

        <div className="tm-card">
          <div className="tm-kpi-label">总延时</div>
          <div className="tm-kpi-value num">{formatSeconds(summary.totalMs.avg)}</div>
          <div className="tm-kpi-sub num">
            P50 {formatSeconds(summary.totalMs.p50)} · P90 {formatSeconds(summary.totalMs.p90)}
          </div>
        </div>

        <div className="tm-card">
          <div className="tm-kpi-label">输出速度 (端到端)</div>
          <div className="tm-kpi-value num">{formatTps(summary.tokensPerSec.avg)}</div>
          <div className="tm-kpi-sub num">
            P50 {formatTps(summary.tokensPerSec.p50)} · P90 {formatTps(summary.tokensPerSec.p90)}
          </div>
        </div>

        <div className="tm-card">
          <div className="tm-kpi-label">已计时请求</div>
          <div className="tm-kpi-value num">{formatExactTokens(summary.timedRequests)}</div>
          <div className="tm-kpi-sub num">
            无计时数据 {formatExactTokens(summary.untimedRequests)} 条（如上下文压缩）
          </div>
        </div>
      </div>

      <div className="tm-muted" style={{ paddingLeft: 2 }}>
        输出速度 = 输出 Token(含 Thinking) ÷ 总延时（端到端速度，避免思考与工具调用整包缓冲导致的虚高）；首字延时为客户端收到首个可见内容或工具块的时间；所有时间均为
        Antigravity 客户端本地记录，含网络往返耗时。
      </div>

      <div className="tm-card">
        <div className="tm-section-header">
          <h3 className="tm-section-title">按模型对比</h3>
          {busy && <span className="tm-muted">更新中...</span>}
        </div>

        {byModel.length === 0 ? (
          <div className="tm-empty">当前筛选范围内没有已计时的请求数据</div>
        ) : (
          <div className="tm-table-wrap">
            <table className="tm-table">
              <thead>
                <tr>
                  <th>模型</th>
                  <th className="r">请求</th>
                  <th className="r">首字 平均 / P50 / P90</th>
                  <th className="r">总延时 平均 / P90</th>
                  <th className="r">速度 平均 / P50</th>
                  <th className="r">输出 Token</th>
                </tr>
              </thead>
              <tbody className="num">
                {byModel.map((m) => (
                  <tr key={m.model}>
                    <td>
                      <span className="tm-pill">{m.model}</span>
                    </td>
                    <td className="r">{formatExactTokens(m.requests)}</td>
                    <td className="r">
                      {formatSeconds(m.ttftMs.avg)} / {formatSeconds(m.ttftMs.p50)} /{" "}
                      {formatSeconds(m.ttftMs.p90)}
                    </td>
                    <td className="r">
                      {formatSeconds(m.totalMs.avg)} / {formatSeconds(m.totalMs.p90)}
                    </td>
                    <td className="r">
                      {formatTps(m.tokensPerSec.avg)} / {formatTps(m.tokensPerSec.p50)}
                    </td>
                    <td className="r" title={formatExactTokens(m.outputTokens)}>
                      {formatCompactTokens(m.outputTokens)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="tm-card">
        <div className="tm-section-header">
          <div>
            <h3 className="tm-section-title">请求明细</h3>
            <span className="tm-muted">
              展示 {requests.length} / 共 {totalMatched} 条
            </span>
          </div>
          <button
            type="button"
            className="tm-btn"
            disabled={requests.length === 0}
            onClick={exportCsv}
          >
            {copied ? "已导出 CSV" : "导出 CSV"}
          </button>
        </div>

        {requests.length === 0 ? (
          <div className="tm-empty">没有符合筛选条件的已计时请求</div>
        ) : (
          <div className="tm-table-wrap">
            <table className="tm-table">
              <thead>
                <tr>
                  <th
                    className="tm-th-sort"
                    onClick={() => onSort("time")}
                    title="按请求开始时间排序"
                  >
                    时间{sortArrow("time")}
                  </th>
                  <th>会话</th>
                  <th>模型</th>
                  <th className="r">输入</th>
                  <th className="r">缓存读</th>
                  <th
                    className="r tm-th-sort"
                    onClick={() => onSort("output")}
                    title="按输出 Token 数排序"
                  >
                    输出{sortArrow("output")}
                  </th>
                  <th
                    className="r tm-th-sort"
                    onClick={() => onSort("ttft")}
                    title="按首字延时排序"
                  >
                    首字{sortArrow("ttft")}
                  </th>
                  <th
                    className="r tm-th-sort"
                    onClick={() => onSort("total")}
                    title="按总延时排序"
                  >
                    总延时{sortArrow("total")}
                  </th>
                  <th
                    className="r tm-th-sort"
                    onClick={() => onSort("speed")}
                    title="按输出速度排序"
                  >
                    速度{sortArrow("speed")}
                  </th>
                </tr>
              </thead>
              <tbody className="num">
                {requests.map((r) => (
                  <tr key={r.key}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {formatLocalDateTimeSec(r.startedAt, timeZone)}
                    </td>
                    <td style={{ maxWidth: 220 }}>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <span
                          className={`tm-pill ${r.source === "app" ? "tm-pill-app" : "tm-pill-cli"}`}
                        >
                          {r.source.toUpperCase()}
                        </span>
                        {r.isArchived && (
                          <span
                            className="tm-pill tm-pill-archived"
                            title="原对话已删除，计时数据来自本地持久化归档"
                          >
                            已删
                          </span>
                        )}
                        <span
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            fontWeight: 500,
                          }}
                          title={`${r.conversationTitle} (${r.conversationId})`}
                        >
                          {r.conversationTitle}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="tm-pill">{r.model}</span>
                    </td>
                    <td className="r" title={formatExactTokens(r.inputTokens)}>
                      {formatCompactTokens(r.inputTokens)}
                    </td>
                    <td className="r" title={formatExactTokens(r.cacheReadTokens)}>
                      {formatCompactTokens(r.cacheReadTokens)}
                    </td>
                    <td className="r" title={formatExactTokens(r.outputTokens)}>
                      {formatCompactTokens(r.outputTokens)}
                    </td>
                    <td className={`r ${latencyClass(r.ttftMs)}`}>
                      {formatSeconds(r.ttftMs)}
                    </td>
                    <td className="r">{formatSeconds(r.totalMs)}</td>
                    <td
                      className={`r ${speedClass(r.tokensPerSec)}`}
                      title={
                        r.tokensPerSec === null
                          ? "输出 Token 为 0"
                          : `端到端：${formatExactTokens(r.outputTokens)} tokens ÷ ${(r.totalMs / 1000).toFixed(2)}s（首字后 ${(r.generationMs / 1000).toFixed(2)}s）`
                      }
                    >
                      {formatTps(r.tokensPerSec)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
