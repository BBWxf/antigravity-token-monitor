import React, { useMemo, useState } from "react";
import type { CacheWriteMode, ConversationSummaryItem } from "../../shared/types";
import {
  escapeCsvCell,
  formatCompactTokens,
  formatExactTokens,
  formatLocalDateTime,
  formatUsd,
} from "../format";

interface SessionsPanelProps {
  conversations: ConversationSummaryItem[];
  totalConversationCount: number;
  deletedArchivedCount: number;
  timeZone: string;
  cacheWriteMode: CacheWriteMode;
  onDeleteArchived: (options: {
    conversationKeys?: string[];
    clearAllDeleted?: boolean;
  }) => Promise<void>;
}

type SortKey = "time" | "cost" | "tokens";

export const SessionsPanel: React.FC<SessionsPanelProps> = ({
  conversations,
  totalConversationCount,
  deletedArchivedCount,
  timeZone,
  cacheWriteMode,
  onDeleteArchived,
}) => {
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("time");
  const [copied, setCopied] = useState(false);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [purging, setPurging] = useState(false);

  const handleRemoveSingle = async (convKey: string) => {
    if (confirmKey !== convKey) {
      setConfirmKey(convKey);
      setConfirmClearAll(false);
      return;
    }
    setPurging(true);
    try {
      await onDeleteArchived({ conversationKeys: [convKey] });
    } finally {
      setConfirmKey(null);
      setPurging(false);
    }
  };

  const handleClearAllDeleted = async () => {
    if (!confirmClearAll) {
      setConfirmClearAll(true);
      setConfirmKey(null);
      return;
    }
    setPurging(true);
    try {
      await onDeleteArchived({ clearAllDeleted: true });
    } finally {
      setConfirmClearAll(false);
      setPurging(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? conversations.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.id.toLowerCase().includes(q) ||
            c.primaryModel.toLowerCase().includes(q),
        )
      : [...conversations];

    list.sort((a, b) => {
      if (sortBy === "cost") return b.totalCostUsd - a.totalCostUsd;
      if (sortBy === "tokens") return b.totalTokens - a.totalTokens;
      return b.lastTimestamp.localeCompare(a.lastTimestamp);
    });
    return list;
  }, [conversations, search, sortBy]);

  const exportCsv = async () => {
    const headers = [
      "ID",
      "Source",
      "Status",
      "Title",
      "PrimaryModel",
      "LastTime",
      "Requests",
      "InputTokens",
      "OutputTokens",
      "CacheReadTokens",
      "CacheWriteTokens",
      "TotalTokens",
      "EstimatedCostUSD",
    ];
    const lines = [headers.join(",")];
    for (const c of filtered) {
      lines.push(
        [
          c.id,
          c.source,
          c.isArchived ? "archived" : "active",
          c.title,
          c.primaryModel,
          c.lastTimestamp,
          c.requests,
          c.inputTokens,
          c.outputTokens,
          c.cacheReadTokens,
          c.cacheWriteTokens,
          c.totalTokens,
          c.totalCostUsd.toFixed(6),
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
      a.download = `antigravity-token-sessions-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // Fallback to clipboard copy if download is blocked in sandboxed iframe
      await navigator.clipboard?.writeText(csv);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="tm-card">
      <div className="tm-section-header">
        <div>
          <h3 className="tm-section-title">会话明细</h3>
          <span className="tm-muted">
            展示最近 {conversations.length} / 共 {totalConversationCount} 个匹配会话
          </span>
        </div>
        <div className="tm-filter-row">
          <input
            type="search"
            className="tm-input"
            placeholder="搜索标题、模型或 ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="tm-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
          >
            <option value="time">按最近活跃</option>
            <option value="cost">按费用降序</option>
            <option value="tokens">按总 Token 降序</option>
          </select>
          {deletedArchivedCount > 0 && (
            <button
              type="button"
              className={`tm-btn ${confirmClearAll ? "tm-btn-danger" : ""}`}
              disabled={purging}
              title="从本地归档中永久清除所有原对话已删除的记录（不影响仍在磁盘上的对话）"
              onClick={handleClearAllDeleted}
              onBlur={() => setConfirmClearAll(false)}
            >
              {confirmClearAll
                ? `确认清空 ${deletedArchivedCount} 条已删归档?`
                : `清理已删归档 (${deletedArchivedCount})`}
            </button>
          )}
          <button type="button" className="tm-btn" onClick={exportCsv}>
            {copied ? "已导出 CSV" : "导出 CSV"}
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="tm-empty">没有找到匹配的会话</div>
      ) : (
        <div className="tm-table-wrap">
          <table className="tm-table">
            <thead>
              <tr>
                <th>会话</th>
                <th>来源</th>
                <th>主模型</th>
                <th className="r">请求</th>
                <th className="r">输入</th>
                <th className="r">输出(含思考)</th>
                <th className="r">缓存读</th>
                <th className="r">缓存写</th>
                <th className="r">总计</th>
                <th className="r">等额费用</th>
              </tr>
            </thead>
            <tbody className="num">
              {filtered.map((c) => {
                const convKey = `${c.source}:${c.id}`;
                return (
                <tr key={convKey}>
                  <td style={{ maxWidth: 260 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <span
                        style={{
                          fontWeight: 600,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={c.title}
                      >
                        {c.title}
                      </span>
                      {c.isArchived && (
                        <span
                          className="tm-pill tm-pill-archived"
                          style={{ flexShrink: 0 }}
                          title="原对话已从 Antigravity 删除，当前数据来自本地持久化归档"
                        >
                          已删归档
                        </span>
                      )}
                    </div>
                    <div
                      className="tm-muted"
                      style={{ display: "flex", alignItems: "center", gap: 6 }}
                    >
                      <span>
                        {formatLocalDateTime(c.lastTimestamp, timeZone)} · {c.id.slice(0, 8)}
                      </span>
                      {c.isArchived && (
                        <button
                          type="button"
                          className={`tm-btn tm-btn-sm ${confirmKey === convKey ? "tm-btn-danger" : ""}`}
                          disabled={purging}
                          onClick={() => handleRemoveSingle(convKey)}
                          onBlur={() => {
                            if (confirmKey === convKey) setConfirmKey(null);
                          }}
                        >
                          {confirmKey === convKey ? "确认移除" : "移除归档"}
                        </button>
                      )}
                    </div>
                  </td>
                  <td>
                    <span
                      className={`tm-pill ${c.source === "app" ? "tm-pill-app" : "tm-pill-cli"}`}
                    >
                      {c.source.toUpperCase()}
                    </span>
                  </td>
                  <td>
                    <span className="tm-pill">{c.primaryModel}</span>
                  </td>
                  <td className="r">{c.requests}</td>
                  <td className="r" title={formatExactTokens(c.inputTokens)}>
                    {formatCompactTokens(c.inputTokens)}
                  </td>
                  <td className="r" title={formatExactTokens(c.outputTokens)}>
                    {formatCompactTokens(c.outputTokens)}
                  </td>
                  <td className="r" title={formatExactTokens(c.cacheReadTokens)}>
                    {formatCompactTokens(c.cacheReadTokens)}
                  </td>
                  <td className="r">
                    {c.cacheWriteTokens > 0
                      ? formatCompactTokens(c.cacheWriteTokens)
                      : cacheWriteMode === "estimated"
                        ? "0"
                        : "N/A"}
                  </td>
                  <td className="r" title={formatExactTokens(c.totalTokens)}>
                    <strong>{formatCompactTokens(c.totalTokens)}</strong>
                  </td>
                  <td className="r">
                    <strong>{formatUsd(c.totalCostUsd)}</strong>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
