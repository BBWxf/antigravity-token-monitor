import React, { useEffect, useState } from "react";
import type {
  CacheWriteMode,
  DashboardPayload,
  ModelPrice,
  PricingConfigPayload,
} from "../../shared/types";
import { formatCompactTokens, formatExactTokens, formatPercent, formatUsd } from "../format";

interface BillingPanelProps {
  dashboard: DashboardPayload;
  pricing: PricingConfigPayload | null;
  cacheWriteMode: CacheWriteMode;
  onSaveOverrides: (overrides: ModelPrice[]) => Promise<void>;
  onResetOverride: (modelKey?: string) => Promise<void>;
}

export const BillingPanel: React.FC<BillingPanelProps> = ({
  dashboard,
  pricing,
  cacheWriteMode,
  onSaveOverrides,
  onResetOverride,
}) => {
  const [drafts, setDrafts] = useState<Record<string, ModelPrice>>({});
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newModel, setNewModel] = useState<ModelPrice>({
    key: "",
    displayName: "",
    provider: "Other",
    inputPer1M: 1.0,
    outputPer1M: 5.0,
    cacheReadPer1M: 0.1,
    cacheWritePer1M: 1.25,
    cacheWrite1hPer1M: 2.0,
  });

  useEffect(() => {
    if (!pricing) return;
    const map: Record<string, ModelPrice> = {};
    for (const m of pricing.models) {
      map[m.key] = { ...m };
    }
    setDrafts(map);
  }, [pricing]);

  const updateDraftField = (
    key: string,
    field: "inputPer1M" | "outputPer1M" | "cacheReadPer1M" | "cacheWritePer1M" | "cacheWrite1hPer1M",
    val: string,
  ) => {
    const num = Number(val);
    if (Number.isNaN(num) || num < 0) return;
    setDrafts((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        [field]: num,
      },
    }));
  };

  const handleSaveAll = async () => {
    const list = Object.values(drafts);
    if (list.length === 0) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await onSaveOverrides(list);
      setStatusMsg("单价已保存并实时重算费用");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSingle = async (key: string) => {
    const item = drafts[key];
    if (!item) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await onSaveOverrides([item]);
      setStatusMsg(`已更新 ${item.displayName} 单价`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleAddCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = newModel.key.trim().toLowerCase();
    if (!key) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await onSaveOverrides([
        {
          ...newModel,
          key,
          displayName: newModel.displayName.trim() || key,
        },
      ]);
      setShowAddForm(false);
      setNewModel({
        key: "",
        displayName: "",
        provider: "Other",
        inputPer1M: 1.0,
        outputPer1M: 5.0,
        cacheReadPer1M: 0.1,
        cacheWritePer1M: 1.25,
        cacheWrite1hPer1M: 2.0,
      });
      setStatusMsg(`已添加模型 ${key} 的自定义单价`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const { totals, byModel } = dashboard;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {totals.unpricedModels.length > 0 && (
        <div className="tm-banner-warn">
          <div>
            <strong>发现未配置官方单价的模型：</strong>
            {totals.unpricedModels.join(", ")}（当前费用按 $0.00 计算，可在下方添加自定义单价）
          </div>
          <button
            type="button"
            className="tm-btn"
            onClick={() => {
              setShowAddForm(true);
              setNewModel((prev) => ({
                ...prev,
                key: totals.unpricedModels[0],
                displayName: totals.unpricedModels[0],
              }));
            }}
          >
            立即配置
          </button>
        </div>
      )}

      <div className="tm-card">
        <div className="tm-section-header">
          <div>
            <h3 className="tm-section-title">按模型官方 API 等额计费明细 (USD)</h3>
            <span className="tm-muted">
              输出 Token 已包含 Thinking 思考长度，且与主流官方 API 同价计费
            </span>
          </div>
          <div style={{ fontSize: 13, fontWeight: 700 }} className="num">
            合计: {formatUsd(totals.totalCostUsd)}
          </div>
        </div>

        {byModel.length === 0 ? (
          <div className="tm-empty">当前筛选条件无模型调用记录</div>
        ) : (
          <div className="tm-table-wrap">
            <table className="tm-table">
              <thead>
                <tr>
                  <th>模型</th>
                  <th className="r">调用数</th>
                  <th className="r">输入 (Tokens / $)</th>
                  <th className="r">输出含思考 (Tokens / $)</th>
                  <th className="r">缓存读取 (Tokens / $)</th>
                  <th className="r">缓存写入</th>
                  <th className="r">总费用</th>
                  <th className="r">占比</th>
                </tr>
              </thead>
              <tbody className="num">
                {byModel.map((m) => (
                  <tr key={m.model}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{m.model}</div>
                      <div className="tm-muted">
                        {m.provider} · 映射 {m.pricingKey}
                        {!m.isPriced && (
                          <span className="tm-pill tm-pill-warn" style={{ marginLeft: 6 }}>
                            未定价
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="r">{m.requests}</td>
                    <td className="r">
                      <div title={formatExactTokens(m.billableInputTokens)}>
                        {formatCompactTokens(m.billableInputTokens)}
                      </div>
                      <div className="tm-muted">{formatUsd(m.inputCostUsd)}</div>
                    </td>
                    <td className="r">
                      <div title={formatExactTokens(m.outputTokens)}>
                        {formatCompactTokens(m.outputTokens)}
                      </div>
                      <div className="tm-muted">{formatUsd(m.outputCostUsd)}</div>
                    </td>
                    <td className="r">
                      <div title={formatExactTokens(m.cacheReadTokens)}>
                        {formatCompactTokens(m.cacheReadTokens)}
                      </div>
                      <div className="tm-muted">{formatUsd(m.cacheReadCostUsd)}</div>
                    </td>
                    <td className="r">
                      {m.cacheWriteTokens > 0 ? (
                        <>
                          <div>{formatCompactTokens(m.cacheWriteTokens)}</div>
                          <div className="tm-muted">{formatUsd(m.cacheWriteCostUsd)}</div>
                        </>
                      ) : (
                        <span className="tm-muted">
                          {cacheWriteMode === "estimated" && m.provider === "Anthropic"
                            ? "0"
                            : "N/A"}
                        </span>
                      )}
                    </td>
                    <td className="r">
                      <strong>{formatUsd(m.totalCostUsd)}</strong>
                    </td>
                    <td className="r" style={{ whiteSpace: "nowrap" }}>
                      <span className="tm-share-bar">
                        <span
                          className="tm-share-fill"
                          style={{ width: `${Math.min(100, m.costShare * 100)}%` }}
                        />
                      </span>
                      {formatPercent(m.costShare)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="num">
                <tr>
                  <td>合计</td>
                  <td className="r">{totals.requests}</td>
                  <td className="r">
                    <div>{formatCompactTokens(totals.billableInputTokens)}</div>
                    <div className="tm-muted">{formatUsd(totals.inputCostUsd)}</div>
                  </td>
                  <td className="r">
                    <div>{formatCompactTokens(totals.outputTokens)}</div>
                    <div className="tm-muted">{formatUsd(totals.outputCostUsd)}</div>
                  </td>
                  <td className="r">
                    <div>{formatCompactTokens(totals.cacheReadTokens)}</div>
                    <div className="tm-muted">{formatUsd(totals.cacheReadCostUsd)}</div>
                  </td>
                  <td className="r">
                    {totals.cacheWriteTokens > 0 ? (
                      <>
                        <div>{formatCompactTokens(totals.cacheWriteTokens)}</div>
                        <div className="tm-muted">{formatUsd(totals.cacheWriteCostUsd)}</div>
                      </>
                    ) : (
                      "N/A"
                    )}
                  </td>
                  <td className="r">{formatUsd(totals.totalCostUsd)}</td>
                  <td className="r">100%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      <div className="tm-card">
        <div className="tm-section-header">
          <div>
            <h3 className="tm-section-title">官方 API 单价表 (USD / 1M Tokens)</h3>
            <span className="tm-muted">
              支持随时修改或新增自定义模型单价，保存在插件持久化数据目录
            </span>
          </div>
          <div className="tm-filter-row">
            <button
              type="button"
              className="tm-btn"
              onClick={() => setShowAddForm((v) => !v)}
            >
              {showAddForm ? "取消新增" : "+ 新增模型单价"}
            </button>
            <button
              type="button"
              className="tm-btn"
              disabled={saving}
              onClick={() => onResetOverride(undefined)}
            >
              全部恢复默认
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-primary"
              disabled={saving}
              onClick={handleSaveAll}
            >
              {saving ? "保存中..." : "保存全部单价"}
            </button>
          </div>
        </div>

        {statusMsg && (
          <div style={{ marginBottom: 8, fontSize: 12, color: "var(--tm-accent)" }}>
            {statusMsg}
          </div>
        )}

        {showAddForm && (
          <form
            onSubmit={handleAddCustom}
            style={{
              marginBottom: 12,
              padding: 10,
              borderRadius: 8,
              border: "1px solid var(--tm-border)",
              background: "var(--tm-bg)",
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              alignItems: "flex-end",
            }}
          >
            <div>
              <div className="tm-muted">模型标识 (Model Key)</div>
              <input
                className="tm-input"
                required
                placeholder="如 gemini-4-pro"
                value={newModel.key}
                onChange={(e) => setNewModel({ ...newModel, key: e.target.value })}
              />
            </div>
            <div>
              <div className="tm-muted">显示名称</div>
              <input
                className="tm-input"
                placeholder="如 Gemini 4 Pro"
                value={newModel.displayName}
                onChange={(e) =>
                  setNewModel({ ...newModel, displayName: e.target.value })
                }
              />
            </div>
            <div>
              <div className="tm-muted">厂商</div>
              <select
                className="tm-select"
                value={newModel.provider}
                onChange={(e) =>
                  setNewModel({
                    ...newModel,
                    provider: e.target.value as "Google" | "Anthropic" | "Other",
                  })
                }
              >
                <option value="Google">Google</option>
                <option value="Anthropic">Anthropic</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <div className="tm-muted">输入 $/1M</div>
              <input
                type="number"
                step="0.001"
                min="0"
                className="tm-num-input"
                value={newModel.inputPer1M}
                onChange={(e) =>
                  setNewModel({ ...newModel, inputPer1M: Number(e.target.value) || 0 })
                }
              />
            </div>
            <div>
              <div className="tm-muted">输出 $/1M</div>
              <input
                type="number"
                step="0.001"
                min="0"
                className="tm-num-input"
                value={newModel.outputPer1M}
                onChange={(e) =>
                  setNewModel({ ...newModel, outputPer1M: Number(e.target.value) || 0 })
                }
              />
            </div>
            <div>
              <div className="tm-muted">缓存读 $/1M</div>
              <input
                type="number"
                step="0.001"
                min="0"
                className="tm-num-input"
                value={newModel.cacheReadPer1M}
                onChange={(e) =>
                  setNewModel({
                    ...newModel,
                    cacheReadPer1M: Number(e.target.value) || 0,
                  })
                }
              />
            </div>
            <div>
              <div className="tm-muted">缓存写 5m $/1M</div>
              <input
                type="number"
                step="0.001"
                min="0"
                className="tm-num-input"
                value={newModel.cacheWritePer1M}
                onChange={(e) =>
                  setNewModel({
                    ...newModel,
                    cacheWritePer1M: Number(e.target.value) || 0,
                  })
                }
              />
            </div>
            <button type="submit" className="tm-btn tm-btn-primary" disabled={saving}>
              添加并保存
            </button>
          </form>
        )}

        <div className="tm-table-wrap">
          <table className="tm-table">
            <thead>
              <tr>
                <th>模型 Key</th>
                <th>厂商</th>
                <th className="r">输入 $/1M</th>
                <th className="r">输出 $/1M</th>
                <th className="r">缓存读 $/1M</th>
                <th className="r">缓存写(5m) $/1M</th>
                <th className="r">缓存写(1h) $/1M</th>
                <th className="r">操作</th>
              </tr>
            </thead>
            <tbody>
              {(pricing?.models ?? []).map((m) => {
                const d = drafts[m.key] ?? m;
                return (
                  <tr key={m.key}>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {m.displayName}
                        {m.isOverridden && (
                          <span className="tm-pill tm-pill-app" style={{ marginLeft: 6 }}>
                            已修改
                          </span>
                        )}
                      </div>
                      <div className="tm-muted">{m.key}</div>
                    </td>
                    <td>{m.provider}</td>
                    <td className="r">
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        className="tm-num-input"
                        value={d.inputPer1M}
                        onChange={(e) =>
                          updateDraftField(m.key, "inputPer1M", e.target.value)
                        }
                      />
                    </td>
                    <td className="r">
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        className="tm-num-input"
                        value={d.outputPer1M}
                        onChange={(e) =>
                          updateDraftField(m.key, "outputPer1M", e.target.value)
                        }
                      />
                    </td>
                    <td className="r">
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        className="tm-num-input"
                        value={d.cacheReadPer1M}
                        onChange={(e) =>
                          updateDraftField(m.key, "cacheReadPer1M", e.target.value)
                        }
                      />
                    </td>
                    <td className="r">
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        className="tm-num-input"
                        value={d.cacheWritePer1M}
                        onChange={(e) =>
                          updateDraftField(m.key, "cacheWritePer1M", e.target.value)
                        }
                      />
                    </td>
                    <td className="r">
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        className="tm-num-input"
                        value={d.cacheWrite1hPer1M ?? d.cacheWritePer1M}
                        onChange={(e) =>
                          updateDraftField(m.key, "cacheWrite1hPer1M", e.target.value)
                        }
                      />
                    </td>
                    <td className="r" style={{ whiteSpace: "nowrap" }}>
                      <button
                        type="button"
                        className="tm-btn"
                        disabled={saving}
                        onClick={() => handleSaveSingle(m.key)}
                        style={{ marginRight: 4 }}
                      >
                        应用
                      </button>
                      {m.isOverridden && (
                        <button
                          type="button"
                          className="tm-btn"
                          disabled={saving}
                          onClick={() => onResetOverride(m.key)}
                        >
                          重置
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="tm-muted" style={{ marginTop: 10, lineHeight: 1.6 }}>
          计费口径说明：1) Google Gemini 与 Anthropic Claude 官方 API 均将内部 Thinking（思考）Token
          计入 Output Token 并按相同输出单价计费，本机 <code>transcript.jsonl</code> 中的{" "}
          <code>output_tokens</code> 已包含思考 Token。2) Gemini 隐式缓存不收缓存写入溢价；Claude
          仅在开启右上角“估算模式”时按同会话缓存读取增量估算写入费，并自动从普通输入中扣除对应 Token 以避免重复计费。
        </div>
      </div>
    </div>
  );
};
