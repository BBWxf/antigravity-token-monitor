import React, { useMemo, useState } from "react";
import type { DailySummary } from "../../shared/types";
import { formatCompactTokens, formatExactTokens, formatUsd } from "../format";

interface TrendChartProps {
  daily: DailySummary[];
  cacheWriteEstimated: boolean;
}

type ChartMetric = "tokens" | "cost";

export const TrendChart: React.FC<TrendChartProps> = ({
  daily,
  cacheWriteEstimated,
}) => {
  const [metric, setMetric] = useState<ChartMetric>("tokens");
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const visibleDays = useMemo(() => {
    if (daily.length <= 45) return daily;
    return daily.slice(daily.length - 45);
  }, [daily]);

  const maxVal = useMemo(() => {
    let m = 0;
    for (const d of visibleDays) {
      const val =
        metric === "tokens"
          ? d.inputTokens + d.cacheWriteTokens + d.cacheReadTokens + d.outputTokens
          : d.totalCostUsd;
      if (val > m) m = val;
    }
    return m > 0 ? m : 1;
  }, [visibleDays, metric]);

  const selectedDay =
    activeIdx !== null && visibleDays[activeIdx]
      ? visibleDays[activeIdx]
      : visibleDays.length > 0
        ? visibleDays[visibleDays.length - 1]
        : null;

  const width = 760;
  const height = 210;
  const padL = 54;
  const padR = 14;
  const padT = 14;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const barStep = visibleDays.length > 0 ? plotW / visibleDays.length : plotW;
  const barW = Math.max(4, Math.min(28, barStep * 0.66));

  return (
    <div className="tm-card">
      <div className="tm-section-header">
        <div>
          <h3 className="tm-section-title">每日趋势</h3>
          <span className="tm-muted">
            {daily.length > 45
              ? `展示最近 45 天（共 ${daily.length} 天有记录）`
              : `共 ${daily.length} 天有调用记录`}
          </span>
        </div>
        <div className="tm-seg">
          <button
            type="button"
            className={metric === "tokens" ? "active" : ""}
            onClick={() => setMetric("tokens")}
          >
            Token 分布
          </button>
          <button
            type="button"
            className={metric === "cost" ? "active" : ""}
            onClick={() => setMetric("cost")}
          >
            每日费用 (USD)
          </button>
        </div>
      </div>

      {visibleDays.length === 0 ? (
        <div className="tm-empty">所选范围内暂无调用记录</div>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            style={{ width: "100%", height: "auto", display: "block" }}
            role="img"
            aria-label="每日趋势图"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const y = padT + plotH * (1 - t);
              const labelVal = maxVal * t;
              return (
                <g key={t}>
                  <line
                    x1={padL}
                    x2={width - padR}
                    y1={y}
                    y2={y}
                    stroke="var(--tm-border)"
                    strokeDasharray={t === 0 ? undefined : "3 3"}
                    strokeWidth={1}
                  />
                  <text
                    x={padL - 6}
                    y={y + 4}
                    textAnchor="end"
                    fontSize={10}
                    fill="var(--tm-fg-3)"
                  >
                    {metric === "tokens"
                      ? formatCompactTokens(labelVal)
                      : formatUsd(labelVal)}
                  </text>
                </g>
              );
            })}

            {visibleDays.map((d, idx) => {
              const x = padL + idx * barStep + (barStep - barW) / 2;
              const isSelected = selectedDay?.date === d.date;

              const segments =
                metric === "tokens"
                  ? [
                      { v: d.cacheReadTokens, color: "var(--tm-cache-read)" },
                      { v: d.inputTokens, color: "var(--tm-input)" },
                      { v: d.cacheWriteTokens, color: "var(--tm-cache-write)" },
                      { v: d.outputTokens, color: "var(--tm-output)" },
                    ]
                  : [
                      { v: d.cacheReadCostUsd, color: "var(--tm-cache-read)" },
                      { v: d.inputCostUsd, color: "var(--tm-input)" },
                      { v: d.cacheWriteCostUsd, color: "var(--tm-cache-write)" },
                      { v: d.outputCostUsd, color: "var(--tm-output)" },
                    ];

              let curY = padT + plotH;
              const labelStep = Math.max(1, Math.ceil(visibleDays.length / 7));
              const showXLabel =
                idx === 0 ||
                idx === visibleDays.length - 1 ||
                idx % labelStep === 0;

              return (
                <g
                  key={d.date}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => setActiveIdx(idx)}
                >
                  {isSelected && (
                    <rect
                      x={x - 2}
                      y={padT}
                      width={barW + 4}
                      height={plotH}
                      rx={3}
                      fill="var(--tm-accent-soft)"
                    />
                  )}
                  {segments.map((seg, sIdx) => {
                    if (seg.v <= 0) return null;
                    const h = Math.max(1, (seg.v / maxVal) * plotH);
                    curY -= h;
                    return (
                      <rect
                        key={sIdx}
                        x={x}
                        y={curY}
                        width={barW}
                        height={h}
                        fill={seg.color}
                      />
                    );
                  })}
                  {showXLabel && (
                    <text
                      x={x + barW / 2}
                      y={height - 8}
                      textAnchor="middle"
                      fontSize={10}
                      fill="var(--tm-fg-3)"
                    >
                      {d.date.slice(5)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {selectedDay && (
            <div
              style={{
                marginTop: 8,
                paddingTop: 8,
                borderTop: "1px solid var(--tm-border)",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                fontSize: 12,
              }}
            >
              <div>
                <strong>{selectedDay.date}</strong>{" "}
                <span className="tm-muted">({selectedDay.requests} 次请求)</span>
              </div>
              <div className="tm-legend num">
                <span className="tm-legend-item">
                  <span className="tm-dot" style={{ background: "var(--tm-input)" }} />
                  输入 {formatExactTokens(selectedDay.inputTokens)}
                </span>
                <span className="tm-legend-item">
                  <span className="tm-dot" style={{ background: "var(--tm-output)" }} />
                  输出 {formatExactTokens(selectedDay.outputTokens)}
                </span>
                <span className="tm-legend-item">
                  <span className="tm-dot" style={{ background: "var(--tm-cache-read)" }} />
                  缓存读 {formatExactTokens(selectedDay.cacheReadTokens)}
                </span>
                <span className="tm-legend-item">
                  <span className="tm-dot" style={{ background: "var(--tm-cache-write)" }} />
                  缓存写{" "}
                  {cacheWriteEstimated || selectedDay.cacheWriteTokens > 0
                    ? formatExactTokens(selectedDay.cacheWriteTokens)
                    : "N/A"}
                </span>
                <strong>{formatUsd(selectedDay.totalCostUsd)}</strong>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
