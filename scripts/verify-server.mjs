import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const serverPath = path.join(rootDir, "dist", "server.cjs");
const isLive = process.argv.includes("--live");

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-tm-data-"));
const tempGeminiDir = isLive
  ? null
  : fs.mkdtempSync(path.join(os.tmpdir(), "agy-tm-gemini-"));

function writeJsonl(filePath, rows) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(
    filePath,
    rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
    "utf8",
  );
}

function createSyntheticFixtures(geminiDir) {
  // 1) App Gemini conversation + CHECKPOINT omitting model (should inherit gemini-4-neon-high)
  writeJsonl(
    path.join(
      geminiDir,
      "antigravity",
      "brain",
      "conv-gemini-1",
      ".system_generated",
      "logs",
      "transcript.jsonl",
    ),
    [
      {
        step_index: 0,
        source: "USER",
        type: "USER_INPUT",
        created_at: "2026-10-05T02:00:00Z",
        content: "<USER_REQUEST>Analyze repository layout</USER_REQUEST>",
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-10-05T02:00:05Z",
        model: "gemini-4-neon-high",
        input_tokens: 10000,
        cache_read_tokens: 0,
        output_tokens: 500,
      },
      {
        step_index: 2,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-10-05T02:00:15Z",
        model: "gemini-4-neon-high",
        input_tokens: 2000,
        cache_read_tokens: 10000,
        output_tokens: 300,
      },
      {
        step_index: 3,
        source: "SYSTEM",
        type: "CHECKPOINT",
        created_at: "2026-10-05T02:00:25Z",
        input_tokens: 1000,
        cache_read_tokens: 12000,
        output_tokens: 200,
      },
    ],
  );

  // 2) App Claude conversation with growing cache_read_tokens for cache-write estimation
  writeJsonl(
    path.join(
      geminiDir,
      "antigravity",
      "brain",
      "conv-claude-1",
      ".system_generated",
      "logs",
      "transcript.jsonl",
    ),
    [
      {
        step_index: 0,
        source: "USER",
        type: "USER_INPUT",
        created_at: "2026-10-06T03:00:00Z",
        content: "Refactor parser module",
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-10-06T03:00:10Z",
        model: "claude-opus-5-5-high",
        input_tokens: 8000,
        cache_read_tokens: 1000,
        output_tokens: 1000,
      },
      {
        step_index: 2,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-10-06T03:00:20Z",
        model: "claude-opus-5-5-high",
        input_tokens: 1500,
        cache_read_tokens: 7000,
        output_tokens: 500,
      },
    ],
  );

  // 3) CLI conversation on an earlier date
  writeJsonl(
    path.join(
      geminiDir,
      "antigravity-cli",
      "brain",
      "conv-cli-1",
      ".system_generated",
      "logs",
      "transcript.jsonl",
    ),
    [
      {
        step_index: 0,
        source: "USER",
        type: "USER_INPUT",
        created_at: "2026-09-20T04:00:00Z",
        content: "Quick CLI check",
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-09-20T04:00:05Z",
        model: "gemini-3.8-flash-high",
        input_tokens: 4000,
        cache_read_tokens: 2000,
        output_tokens: 400,
      },
    ],
  );
}

async function main() {
  if (tempGeminiDir) {
    createSyntheticFixtures(tempGeminiDir);
  }

  const serverArgs = ["--no-warnings", serverPath, "--data-dir", tempDataDir];
  if (tempGeminiDir) {
    serverArgs.push("--gemini-dir", tempGeminiDir);
  }

  const transport = new StdioClientTransport({
    command: "node",
    args: serverArgs,
    stderr: "pipe",
  });

  const client = new Client(
    { name: "verify-client", version: "1.0.0" },
    { capabilities: {} },
  );

  try {
    await client.connect(transport);

    // 1. Verify tools and _meta fields
    const toolsRes = await client.listTools();
    const toolsByName = new Map(toolsRes.tools.map((t) => [t.name, t]));

    const openTool = toolsByName.get("open_token_monitor");
    assert.ok(openTool, "open_token_monitor tool must exist");
    assert.equal(
      openTool._meta?.ui?.resourceUri,
      "ui://token-monitor/dashboard.html",
      "open_token_monitor must declare _meta.ui.resourceUri",
    );
    const entrypoints = openTool._meta?.["com.google.antigravity/ui"]?.entrypoints;
    assert.ok(Array.isArray(entrypoints), "entrypoints must be an array");
    const epTypes = new Set(entrypoints.map((e) => e.type));
    assert.ok(epTypes.has("aux_pane"), "entrypoints must include aux_pane");
    assert.ok(epTypes.has("global"), "entrypoints must include global");

    for (const appOnly of [
      "query_token_usage",
      "get_pricing_config",
      "save_pricing_overrides",
      "reset_pricing_overrides",
    ]) {
      const t = toolsByName.get(appOnly);
      assert.ok(t, `${appOnly} must exist`);
      const vis = t._meta?.ui?.visibility;
      assert.ok(
        Array.isArray(vis) && vis.includes("app") && !vis.includes("model"),
        `${appOnly} must have visibility: ["app"] only`,
      );
    }
    console.log("PASS 1: tools/list and _meta entrypoints/visibility verified");

    // 2. Verify UI resource
    const resList = await client.listResources();
    const uiRes = resList.resources.find(
      (r) => r.uri === "ui://token-monitor/dashboard.html",
    );
    assert.ok(uiRes, "UI resource must be listed");
    const readRes = await client.readResource({
      uri: "ui://token-monitor/dashboard.html",
    });
    assert.equal(readRes.contents.length, 1);
    const contentItem = readRes.contents[0];
    assert.equal(contentItem.mimeType, "text/html;profile=mcp-app");
    assert.ok(
      typeof contentItem.text === "string" && contentItem.text.length > 1000,
      "Bundled HTML must be non-empty",
    );
    const htmlBytes = Buffer.byteLength(contentItem.text, "utf8");
    assert.ok(htmlBytes < 10 * 1024 * 1024, `HTML ${htmlBytes} must be < 10 MiB`);
    console.log(`PASS 2: UI resource verified (${(htmlBytes / 1024).toFixed(1)} KB)`);

    // 3. Verify open_token_monitor with empty args {}
    const openCall = await client.callTool({
      name: "open_token_monitor",
      arguments: {},
    });
    assert.ok(!openCall.isError, "open_token_monitor must succeed");
    assert.ok(openCall.content?.length > 0, "open_token_monitor must return text content");
    assert.ok(openCall.structuredContent, "open_token_monitor must return structuredContent");
    const scBytes = Buffer.byteLength(
      JSON.stringify(openCall.structuredContent),
      "utf8",
    );
    assert.ok(scBytes < 1024 * 1024, `structuredContent ${scBytes} must be < 1 MiB`);

    const initialDash = openCall.structuredContent.dashboard;
    if (isLive) {
      assert.ok(initialDash.totals.requests > 0, "Live data must have requests");
      assert.ok(initialDash.totals.totalCostUsd > 0, "Live data must compute USD cost");
      console.log(
        `PASS 3 (live): ${initialDash.totals.requests} calls, ${initialDash.totals.totalTokens} tokens, $${initialDash.totals.totalCostUsd.toFixed(2)}`,
      );
    } else {
      assert.equal(initialDash.totals.requests, 6, "Expected 6 synthetic requests");
      assert.equal(initialDash.totals.conversations, 3, "Expected 3 conversations");
      assert.equal(initialDash.totals.appConversations, 2);
      assert.equal(initialDash.totals.cliConversations, 1);
      assert.equal(initialDash.totals.inputTokens, 26500);
      assert.equal(initialDash.totals.cacheReadTokens, 32000);
      assert.equal(initialDash.totals.outputTokens, 2900);
      assert.equal(initialDash.totals.totalTokens, 61400);
      assert.equal(initialDash.totals.unpricedModels.length, 0, "CHECKPOINT must inherit gemini-4-neon-high");
      console.log(
        `PASS 3 (synthetic): exact totals verified (6 calls, 61400 tokens, $${initialDash.totals.totalCostUsd.toFixed(4)})`,
      );
    }

    // 4. Verify filters (CLI, date range, estimated cache write)
    const cliCall = await client.callTool({
      name: "query_token_usage",
      arguments: { source: "cli", timeZone: "Asia/Shanghai" },
    });
    const cliDash = cliCall.structuredContent;
    assert.equal(cliDash.totals.appConversations, 0);
    if (!isLive) {
      assert.equal(cliDash.totals.requests, 1);
      assert.equal(cliDash.totals.totalTokens, 6400);

      const dateCall = await client.callTool({
        name: "query_token_usage",
        arguments: {
          startDate: "2026-10-01",
          endDate: "2026-10-31",
          timeZone: "Asia/Shanghai",
        },
      });
      const dateDash = dateCall.structuredContent;
      assert.equal(dateDash.totals.requests, 5);
      assert.ok(
        dateDash.daily.every((d) => d.date >= "2026-10-01" && d.date <= "2026-10-31"),
      );
    }

    const estCall = await client.callTool({
      name: "query_token_usage",
      arguments: {
        cacheWriteMode: "estimated",
        cacheWriteTtl: "5m",
        timeZone: "Asia/Shanghai",
      },
    });
    const estDash = estCall.structuredContent;
    assert.equal(
      estDash.totals.billableInputTokens + estDash.totals.cacheWriteTokens,
      estDash.totals.inputTokens,
      "Estimated cache writes must be deducted from billableInputTokens (no double counting)",
    );
    if (!isLive) {
      // Claude step 1 input=8000, cache_read=1000 -> step 2 cache_read=7000 => delta=6000
      assert.equal(estDash.totals.cacheWriteTokens, 6000);
      assert.equal(estDash.totals.billableInputTokens, 20500);
    }
    assert.ok(
      estDash.totals.totalCostUsd >= initialDash.totals.totalCostUsd,
      "Estimated mode must not under-price vs exact mode",
    );
    console.log(
      `PASS 4: Filters & cache write estimation verified (est cacheWrite=${estDash.totals.cacheWriteTokens}, cost=$${estDash.totals.totalCostUsd.toFixed(4)})`,
    );

    // 5. Verify pricing override persistence and reset
    const baseCost = initialDash.totals.totalCostUsd;
    await client.callTool({
      name: "save_pricing_overrides",
      arguments: {
        overrides: [
          {
            key: "gemini-4-neon",
            displayName: "Gemini 4 Neon",
            provider: "Google",
            inputPer1M: 30.0,
            outputPer1M: 150.0,
            cacheReadPer1M: 1.5,
            cacheWritePer1M: 30.0,
          },
        ],
      },
    });
    assert.ok(
      fs.existsSync(path.join(tempDataDir, "pricing-overrides.json")),
      "pricing-overrides.json must be persisted",
    );
    const modifiedCall = await client.callTool({
      name: "query_token_usage",
      arguments: {},
    });
    const modifiedCost = modifiedCall.structuredContent.totals.totalCostUsd;
    assert.ok(
      modifiedCost > baseCost,
      `Expected modified cost (${modifiedCost}) > baseCost (${baseCost})`,
    );

    await client.callTool({
      name: "reset_pricing_overrides",
      arguments: {},
    });
    const restoredCall = await client.callTool({
      name: "query_token_usage",
      arguments: {},
    });
    const restoredCost = restoredCall.structuredContent.totals.totalCostUsd;
    assert.ok(
      Math.abs(restoredCost - baseCost) < 1e-6,
      `Expected restored cost (${restoredCost}) == baseCost (${baseCost})`,
    );
    console.log("PASS 5: Pricing override persistence & reset verified");
  } finally {
    await client.close();
    fs.rmSync(tempDataDir, { recursive: true, force: true });
    if (tempGeminiDir) {
      fs.rmSync(tempGeminiDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error("VERIFY FAILED:", err);
  process.exit(1);
});
