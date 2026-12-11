---
name: token-monitor
description: Open and inspect local Antigravity App and CLI token usage (with persistent archive across deleted conversations), input/output/cache breakdown, date range filters, equivalent official USD API costs, and per-request latency/speed (TTFT, total latency, tok/s) with zero ban risk.
---

# Token Monitor

When the user asks to check, inspect, or monitor Antigravity token consumption, cache hit rates, date-filtered usage, equivalent official API USD billing, or per-request latency and token generation speed:

1. Call the `open_token_monitor` MCP tool (pass optional `startDate`, `endDate`, `source`, or `cacheWriteMode` only if the user explicitly specified them; otherwise pass `{}`).
2. Summarize the key figures returned in the tool result concisely, and let the user interact directly with the rendered Token Monitor UI panel for date picking, model breakdown, CSV export, USD pricing customization, and the「请求性能」tab (TTFT, total latency, and output tok/s per request).
