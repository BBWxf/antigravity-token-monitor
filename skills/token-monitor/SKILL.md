---
name: token-monitor
description: Open and inspect local Antigravity App and CLI token usage, input/output/cache breakdown, date range filters, and equivalent official USD API costs with zero ban risk.
---

# Token Monitor

When the user asks to check, inspect, or monitor Antigravity token consumption, cache hit rates, date-filtered usage, or equivalent official API USD billing:

1. Call the `open_token_monitor` MCP tool (pass optional `startDate`, `endDate`, `source`, or `cacheWriteMode` only if the user explicitly specified them; otherwise pass `{}`).
2. Summarize the key figures returned in the tool result concisely, and let the user interact directly with the rendered Token Monitor UI panel for date picking, model breakdown, CSV export, and USD pricing customization.
