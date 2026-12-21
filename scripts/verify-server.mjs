import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from "@modelcontextprotocol/sdk/client/stdio.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const serverPath = path.join(rootDir, "dist", "server.cjs");
const isLive = process.argv.includes("--live");
const pkgVersion = JSON.parse(
  fs.readFileSync(path.join(rootDir, "package.json"), "utf8"),
).version;

// 本机模拟 GitHub Releases 接口：校验脚本绝不访问真实 GitHub
const mockRelease = { mode: "newer", requests: 0 };
function startMockReleaseServer() {
  const server = http.createServer((req, res) => {
    mockRelease.requests += 1;
    const json = (status, body, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    const repo = "https://github.com/BBWxf/antigravity-token-monitor";
    switch (mockRelease.mode) {
      case "newer":
        return json(200, {
          tag_name: "v99.0.0",
          name: "v99.0.0 synthetic",
          published_at: "2026-12-01T00:00:00Z",
          html_url: `${repo}/releases/tag/v99.0.0`,
        });
      case "same":
        return json(200, {
          tag_name: `v${pkgVersion}`,
          name: `v${pkgVersion}`,
          published_at: "2026-11-01T00:00:00Z",
          html_url: `${repo}/releases/tag/v${pkgVersion}`,
        });
      case "evil":
        return json(200, {
          tag_name: "v99.1.0",
          name: "evil",
          published_at: "2026-12-02T00:00:00Z",
          html_url: "https://evil.example.com/download",
        });
      case "ratelimit":
      default:
        return json(
          403,
          { message: "API rate limit exceeded" },
          {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600),
          },
        );
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/repos/latest` });
    });
  });
}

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

  // 4) App Gemini Helium conversation (released Dec 2026)
  writeJsonl(
    path.join(
      geminiDir,
      "antigravity",
      "brain",
      "conv-helium-1",
      ".system_generated",
      "logs",
      "transcript.jsonl",
    ),
    [
      {
        step_index: 0,
        source: "USER",
        type: "USER_INPUT",
        created_at: "2026-12-20T05:00:00Z",
        content: "Verify Gemini Helium billing",
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-20T05:00:05Z",
        model: "gemini-helium-xhigh",
        input_tokens: 10000,
        cache_read_tokens: 20000,
        output_tokens: 1000,
      },
    ],
  );
}

function encodeVarint(val) {
  let v = Math.floor(val);
  const bytes = [];
  do {
    let b = v % 128;
    v = Math.floor(v / 128);
    if (v > 0) b |= 0x80;
    bytes.push(b);
  } while (v > 0);
  return Buffer.from(bytes);
}

function fieldVarint(fieldNum, val) {
  return Buffer.concat([encodeVarint(fieldNum * 8), encodeVarint(val)]);
}

function fieldBytes(fieldNum, payload) {
  return Buffer.concat([
    encodeVarint(fieldNum * 8 + 2),
    encodeVarint(payload.length),
    payload,
  ]);
}

function fieldFixed64(fieldNum, payload8) {
  return Buffer.concat([encodeVarint(fieldNum * 8 + 1), payload8]);
}

function encodeTimestamp(ms) {
  const sec = Math.floor(ms / 1000);
  const nanos = Math.round((ms % 1000) * 1e6);
  return Buffer.concat([fieldVarint(1, sec), fieldVarint(2, nanos)]);
}

function encodeStepMetadata({ t0, t1, t2, outTokens, includeUsage }) {
  const parts = [
    fieldBytes(1, encodeTimestamp(t0)),
    fieldVarint(3, 2),
    fieldBytes(4, Buffer.from("synthetic-step-meta", "utf8")),
    fieldFixed64(10, Buffer.alloc(8)),
    fieldBytes(6, encodeTimestamp(t1)),
    fieldBytes(7, encodeTimestamp(t2)),
    fieldBytes(8, encodeTimestamp(t2)),
  ];
  if (includeUsage) {
    parts.push(fieldBytes(9, fieldVarint(3, outTokens)));
  }
  return Buffer.concat(parts);
}

async function createSyntheticTimingDbs(geminiDir) {
  let sqliteMod;
  try {
    sqliteMod = await import("node:sqlite");
  } catch {
    return false;
  }
  if (!sqliteMod || typeof sqliteMod.DatabaseSync !== "function") {
    return false;
  }

  const writeDb = (relPath, rows) => {
    const dbPath = path.join(geminiDir, relPath);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = new sqliteMod.DatabaseSync(dbPath);
    try {
      db.exec(
        "CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer NOT NULL DEFAULT 0, metadata blob)",
      );
      const stmt = db.prepare(
        "INSERT INTO steps (idx, step_type, metadata) VALUES (?, ?, ?)",
      );
      for (const row of rows) {
        stmt.run(row.idx, row.stepType, row.metadata);
      }
    } finally {
      db.close();
    }
  };

  // conv-gemini-1: idx0 tool-like (no field 9), idx1 ttft=2000/total=7000/out=500 (71.43 tok/s), idx2 ttft=1500/total=4500/out=300 (66.67 tok/s)
  const g1 = Date.parse("2026-10-05T02:00:05Z");
  const g2 = Date.parse("2026-10-05T02:00:15Z");
  writeDb(path.join("antigravity", "conversations", "conv-gemini-1.db"), [
    {
      idx: 0,
      stepType: 132,
      metadata: encodeStepMetadata({
        t0: Date.parse("2026-10-05T02:00:00Z"),
        t1: Date.parse("2026-10-05T02:00:01Z"),
        t2: Date.parse("2026-10-05T02:00:02Z"),
        outTokens: 0,
        includeUsage: false,
      }),
    },
    {
      idx: 1,
      stepType: 15,
      metadata: encodeStepMetadata({
        t0: g1,
        t1: g1 + 2000,
        t2: g1 + 7000,
        outTokens: 500,
        includeUsage: true,
      }),
    },
    {
      idx: 2,
      stepType: 15,
      metadata: encodeStepMetadata({
        t0: g2,
        t1: g2 + 1500,
        t2: g2 + 4500,
        outTokens: 300,
        includeUsage: true,
      }),
    },
  ]);

  // conv-claude-1: idx1 ttft=3000/total=8000/out=1000 (125.00 tok/s), idx2 omitted (untimed)
  const c1 = Date.parse("2026-10-06T03:00:10Z");
  writeDb(path.join("antigravity", "conversations", "conv-claude-1.db"), [
    {
      idx: 1,
      stepType: 15,
      metadata: encodeStepMetadata({
        t0: c1,
        t1: c1 + 3000,
        t2: c1 + 8000,
        outTokens: 1000,
        includeUsage: true,
      }),
    },
  ]);

  // conv-cli-1: idx1 ttft=1000/total=1020/out=400 (end-to-end 400/1.020 ≈ 392.157 tok/s)
  const cli1 = Date.parse("2026-09-20T04:00:05Z");
  writeDb(path.join("antigravity-cli", "conversations", "conv-cli-1.db"), [
    {
      idx: 1,
      stepType: 15,
      metadata: encodeStepMetadata({
        t0: cli1,
        t1: cli1 + 1000,
        t2: cli1 + 1020,
        outTokens: 400,
        includeUsage: true,
      }),
    },
  ]);

  return true;
}

async function main() {
  let syntheticDbReady = false;
  if (tempGeminiDir) {
    createSyntheticFixtures(tempGeminiDir);
    syntheticDbReady = await createSyntheticTimingDbs(tempGeminiDir);
  }

  const serverArgs = ["--no-warnings", serverPath, "--data-dir", tempDataDir];
  if (tempGeminiDir) {
    serverArgs.push("--gemini-dir", tempGeminiDir);
  }

  const mock = await startMockReleaseServer();
  const serverEnv = { ...getDefaultEnvironment(), TOKEN_MONITOR_UPDATE_URL: mock.url };

  const transport = new StdioClientTransport({
    command: "node",
    args: serverArgs,
    env: serverEnv,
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
      "query_request_performance",
      "get_pricing_config",
      "save_pricing_overrides",
      "reset_pricing_overrides",
      "delete_archived_conversations",
      "get_update_status",
      "check_for_updates",
      "set_update_auto_check",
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
      assert.equal(initialDash.totals.requests, 7, "Expected 7 synthetic requests");
      assert.equal(initialDash.totals.conversations, 4, "Expected 4 conversations");
      assert.equal(initialDash.totals.appConversations, 3);
      assert.equal(initialDash.totals.cliConversations, 1);
      assert.equal(initialDash.totals.inputTokens, 36500);
      assert.equal(initialDash.totals.cacheReadTokens, 52000);
      assert.equal(initialDash.totals.outputTokens, 3900);
      assert.equal(initialDash.totals.totalTokens, 92400);
      assert.equal(
        initialDash.totals.unpricedModels.length,
        0,
        "CHECKPOINT must inherit gemini-4-neon-high and gemini-helium-xhigh must be priced",
      );
      const heliumModel = initialDash.byModel.find((m) => m.model === "gemini-helium-xhigh");
      assert.ok(heliumModel, "gemini-helium-xhigh must appear in byModel");
      assert.equal(heliumModel.pricingKey, "gemini-helium");
      assert.equal(heliumModel.provider, "Google");
      assert.equal(heliumModel.isPriced, true);
      assert.ok(
        Math.abs(heliumModel.totalCostUsd - 0.024) < 1e-6,
        `Expected gemini-helium-xhigh cost $0.024, got ${heliumModel.totalCostUsd}`,
      );
      console.log(
        `PASS 3 (synthetic): exact totals verified (7 calls, 92400 tokens, $${initialDash.totals.totalCostUsd.toFixed(4)})`,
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
      assert.deepEqual(
        cliDash.availableModels,
        ["gemini-3.8-flash-high"],
        "CLI query availableModels must only contain CLI models",
      );

      const pricingCall = await client.callTool({
        name: "get_pricing_config",
        arguments: {},
      });
      const pricingKeys = new Set(
        pricingCall.structuredContent.models.map((m) => m.key),
      );
      assert.ok(pricingKeys.has("gemini-helium"), "Must include gemini-helium");
      const heliumPrice = pricingCall.structuredContent.models.find(
        (m) => m.key === "gemini-helium",
      );
      assert.equal(heliumPrice.inputPer1M, 1.5);
      assert.equal(heliumPrice.outputPer1M, 7.5);
      assert.equal(heliumPrice.cacheReadPer1M, 0.075);
      assert.ok(pricingKeys.has("claude-sonnet-5-5"), "Must include claude-sonnet-5-5");
      assert.ok(pricingKeys.has("claude-opus-5-5"), "Must include claude-opus-5-5");
      for (const legacy of [
        "claude-sonnet-4-6",
        "claude-opus-4-6",
        "claude-sonnet-4-5",
        "claude-haiku-4-5",
      ]) {
        assert.ok(!pricingKeys.has(legacy), `Deprecated model ${legacy} must be removed`);
      }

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
      assert.deepEqual(
        dateDash.availableModels,
        ["claude-opus-5-5-high", "gemini-4-neon-high"],
        "Date-filtered availableModels must exclude out-of-range models",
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
      assert.equal(estDash.totals.billableInputTokens, 30500);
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

    // 6. Verify query_request_performance
    if (!isLive && !syntheticDbReady) {
      console.log("SKIP PASS 6: node:sqlite unavailable in current Node runtime");
    } else {
      const perfCall = await client.callTool({
        name: "query_request_performance",
        arguments: {},
      });
      assert.ok(!perfCall.isError, "query_request_performance must succeed");
      assert.ok(perfCall.structuredContent, "query_request_performance must return structuredContent");
      const perfBytes = Buffer.byteLength(
        JSON.stringify(perfCall.structuredContent),
        "utf8",
      );
      assert.ok(perfBytes < 1024 * 1024, `perf structuredContent ${perfBytes} must be < 1 MiB`);

      const perf = perfCall.structuredContent;
      if (isLive) {
        assert.equal(perf.timingAvailable, true);
        assert.ok(perf.summary.timedRequests > 0, "Live data must have timed requests");
        for (const r of perf.requests) {
          assert.ok(r.ttftMs >= 0 && r.ttftMs <= r.totalMs, `Invalid timing on ${r.key}`);
          if (r.outputTokens > 0 && r.totalMs > 0) {
            const expectedTps = r.outputTokens / (r.totalMs / 1000);
            assert.ok(
              Math.abs(r.tokensPerSec - expectedTps) < 1e-6,
              `Expected end-to-end speed ${expectedTps} on ${r.key}, got ${r.tokensPerSec}`,
            );
          }
        }
        const ttftP50 = perf.summary.ttftMs.p50;
        const speedP50 = perf.summary.tokensPerSec.p50;
        const speedMax = perf.summary.tokensPerSec.max;
        console.log(
          `PASS 6 (live): timed=${perf.summary.timedRequests}, untimed=${perf.summary.untimedRequests}, ttftP50=${ttftP50 !== null ? (ttftP50 / 1000).toFixed(2) + "s" : "N/A"}, speedP50=${speedP50 !== null ? speedP50.toFixed(1) + " tok/s" : "N/A"}, speedMax=${speedMax !== null ? speedMax.toFixed(1) + " tok/s" : "N/A"}`,
        );
      } else {
        assert.equal(perf.timingAvailable, true);
        assert.equal(perf.summary.timedRequests, 4);
        assert.equal(perf.summary.untimedRequests, 3);
        assert.equal(perf.summary.ttftMs.avg, 1875);
        assert.equal(perf.summary.ttftMs.p50, 1500);
        assert.equal(perf.summary.ttftMs.p90, 3000);
        assert.equal(perf.summary.totalMs.avg, 5130);
        assert.ok(
          Math.abs(perf.summary.tokensPerSec.avg - 163.813) < 0.01,
          `Expected avg speed ~163.81, got ${perf.summary.tokensPerSec.avg}`,
        );
        assert.ok(
          Math.abs(perf.summary.tokensPerSec.max - 392.1569) < 0.01,
          `Expected max speed ~392.16, got ${perf.summary.tokensPerSec.max}`,
        );

        const speedDesc = (
          await client.callTool({
            name: "query_request_performance",
            arguments: { sortBy: "speed", sortDir: "desc" },
          })
        ).structuredContent;
        assert.equal(speedDesc.requests[0].source, "cli");

        const ttftAsc = (
          await client.callTool({
            name: "query_request_performance",
            arguments: { sortBy: "ttft", sortDir: "asc" },
          })
        ).structuredContent;
        assert.equal(ttftAsc.requests[0].ttftMs, 1000);

        const cliPerf = (
          await client.callTool({
            name: "query_request_performance",
            arguments: { source: "cli" },
          })
        ).structuredContent;
        assert.equal(cliPerf.summary.timedRequests, 1);

        const octPerf = (
          await client.callTool({
            name: "query_request_performance",
            arguments: {
              startDate: "2026-10-01",
              endDate: "2026-10-31",
              timeZone: "Asia/Shanghai",
            },
          })
        ).structuredContent;
        assert.equal(octPerf.summary.timedRequests, 3);
        assert.equal(octPerf.summary.untimedRequests, 2);
        console.log(
          `PASS 6 (synthetic): timing metrics verified (timed=4, untimed=3, ttftAvg=1875ms, speedAvg=${perf.summary.tokensPerSec.avg.toFixed(2)} tok/s)`,
        );
      }
    }

    // 7. Verify persistent local archive survives conversation deletion and server restart
    const archivePath = path.join(tempDataDir, "usage-archive.json");
    assert.ok(fs.existsSync(archivePath), "usage-archive.json must be created in dataDir");

    if (isLive) {
      assert.ok(
        initialDash.archiveInfo.totalArchivedConversations > 0,
        "Live archive must record active conversations",
      );
      console.log(
        `PASS 7 (live): persistent archive verified (${initialDash.archiveInfo.totalArchivedConversations} archived, ${initialDash.archiveInfo.deletedArchivedConversations} deleted-preserved)`,
      );
    } else {
      // Simulate Antigravity deleting conv-claude-1 (both transcript dir and conversation db)
      fs.rmSync(
        path.join(tempGeminiDir, "antigravity", "brain", "conv-claude-1"),
        { recursive: true, force: true },
      );
      fs.rmSync(
        path.join(tempGeminiDir, "antigravity", "conversations", "conv-claude-1.db"),
        { force: true },
      );

      // Default query (includeArchived: true) must preserve deleted conversation's usage, cost & title
      const afterDelete = (
        await client.callTool({
          name: "query_token_usage",
          arguments: {},
        })
      ).structuredContent;
      assert.equal(afterDelete.totals.requests, 7, "Deleted conversation calls must be preserved");
      assert.equal(afterDelete.totals.totalTokens, 92400, "Deleted conversation tokens must be preserved");
      assert.equal(afterDelete.totals.archivedConversations, 1);
      assert.equal(afterDelete.archiveInfo.deletedArchivedConversations, 1);
      const archivedConv = afterDelete.conversations.find((c) => c.id === "conv-claude-1");
      assert.ok(archivedConv, "Deleted conversation must still appear in sessions list");
      assert.equal(archivedConv.isArchived, true);
      assert.equal(archivedConv.title, "Refactor parser module");

      // Performance query must also preserve deleted conversation's timing
      if (syntheticDbReady) {
        const afterDeletePerf = (
          await client.callTool({
            name: "query_request_performance",
            arguments: {},
          })
        ).structuredContent;
        assert.equal(afterDeletePerf.summary.timedRequests, 4);
        const archivedPerfItem = afterDeletePerf.requests.find(
          (r) => r.conversationId === "conv-claude-1",
        );
        assert.ok(archivedPerfItem && archivedPerfItem.isArchived === true);

        const activeOnlyPerf = (
          await client.callTool({
            name: "query_request_performance",
            arguments: { includeArchived: false },
          })
        ).structuredContent;
        assert.equal(activeOnlyPerf.summary.timedRequests, 3);
      }

      // includeArchived: false must exclude deleted conversation
      const activeOnly = (
        await client.callTool({
          name: "query_token_usage",
          arguments: { includeArchived: false },
        })
      ).structuredContent;
      assert.equal(activeOnly.totals.requests, 5);
      assert.equal(activeOnly.totals.conversations, 3);
      assert.equal(activeOnly.totals.archivedConversations, 0);
      assert.equal(activeOnly.archiveInfo.deletedArchivedConversations, 1);

      // Restart a fresh MCP server instance against same dataDir to verify on-disk persistence
      const transport2 = new StdioClientTransport({
        command: "node",
        args: [...serverArgs, "--no-background-sync"],
        env: serverEnv,
        stderr: "pipe",
      });
      const client2 = new Client(
        { name: "verify-client-restart", version: "1.0.0" },
        { capabilities: {} },
      );
      try {
        await client2.connect(transport2);
        const restartedDash = (
          await client2.callTool({
            name: "open_token_monitor",
            arguments: {},
          })
        ).structuredContent.dashboard;
        assert.equal(restartedDash.totals.requests, 7);
        assert.equal(restartedDash.totals.totalTokens, 92400);
        assert.equal(restartedDash.totals.archivedConversations, 1);

        // Permanently purge the deleted conversation from archive
        const purgeRes = (
          await client2.callTool({
            name: "delete_archived_conversations",
            arguments: { conversationKeys: ["app:conv-claude-1"] },
          })
        ).structuredContent;
        assert.equal(purgeRes.deletedCount, 1);
        assert.equal(purgeRes.remainingDeletedCount, 0);

        const afterPurge = (
          await client2.callTool({
            name: "query_token_usage",
            arguments: {},
          })
        ).structuredContent;
        assert.equal(afterPurge.totals.requests, 5);
        assert.equal(afterPurge.archiveInfo.deletedArchivedConversations, 0);
      } finally {
        await client2.close();
      }
      console.log(
        "PASS 7 (synthetic): persistent archive survived deletion + restart, toggle & purge verified",
      );
    }

    // 8. Verify optional update check (mock GitHub Releases, never hits real network)
    const callUpdate = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, `${name} must not return isError`);
      return r.structuredContent;
    };
    mockRelease.requests = 0;

    const initialUpdate = await callUpdate("get_update_status");
    assert.equal(initialUpdate.currentVersion, pkgVersion, "currentVersion must match package.json");
    assert.equal(initialUpdate.autoCheckEnabled, false, "Auto check must default to off");
    assert.equal(initialUpdate.checkedNow, false);
    assert.equal(mockRelease.requests, 0, "get_update_status must not hit network when auto check is off");

    mockRelease.mode = "newer";
    const newer = await callUpdate("check_for_updates");
    assert.equal(mockRelease.requests, 1, "Manual check must issue exactly one request");
    assert.equal(newer.checkedNow, true);
    assert.equal(newer.latestVersion, "99.0.0");
    assert.equal(newer.hasUpdate, true);
    assert.equal(newer.lastCheckTrigger, "manual");
    assert.equal(
      newer.releaseUrl,
      "https://github.com/BBWxf/antigravity-token-monitor/releases/tag/v99.0.0",
    );
    assert.ok(
      fs.existsSync(path.join(tempDataDir, "update-check.json")),
      "update-check.json must be persisted in dataDir",
    );

    const cachedUpdate = await callUpdate("get_update_status");
    assert.equal(cachedUpdate.checkedNow, false);
    assert.equal(cachedUpdate.hasUpdate, true, "Cached status must keep hasUpdate");
    assert.equal(mockRelease.requests, 1, "Cached status must not hit network");

    mockRelease.mode = "same";
    const same = await callUpdate("check_for_updates");
    assert.equal(same.hasUpdate, false, "Same version must not report update");
    assert.equal(same.lastError, null);

    mockRelease.mode = "evil";
    const evil = await callUpdate("check_for_updates");
    assert.equal(
      evil.releaseUrl,
      "https://github.com/BBWxf/antigravity-token-monitor/releases",
      "Untrusted html_url must fall back to repository releases page",
    );

    mockRelease.mode = "ratelimit";
    const limited = await callUpdate("check_for_updates");
    assert.ok(limited.lastError && limited.lastError.includes("上限"), "Rate limit must be reported");
    assert.equal(limited.latestVersion, "99.1.0", "Failed check must keep last known version");

    const enabled = await callUpdate("set_update_auto_check", { enabled: true });
    assert.equal(enabled.autoCheckEnabled, true);
    const requestsBeforeAuto = mockRelease.requests;
    const notDue = await callUpdate("get_update_status");
    assert.equal(notDue.checkedNow, false, "Auto check must respect 24h interval");
    assert.equal(mockRelease.requests, requestsBeforeAuto);

    const statePath = path.join(tempDataDir, "update-check.json");
    const stateJson = JSON.parse(fs.readFileSync(statePath, "utf8"));
    stateJson.lastCheckedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    fs.writeFileSync(statePath, JSON.stringify(stateJson), "utf8");
    mockRelease.mode = "newer";
    const due = await callUpdate("get_update_status");
    assert.equal(due.checkedNow, true, "Auto check must run after 24h");
    assert.equal(due.lastCheckTrigger, "auto");
    assert.equal(due.hasUpdate, true);
    assert.equal(mockRelease.requests, requestsBeforeAuto + 1);

    const disabled = await callUpdate("set_update_auto_check", { enabled: false });
    assert.equal(disabled.autoCheckEnabled, false);
    console.log(
      `PASS 8: optional update check verified (mock requests=${mockRelease.requests}, default off, manual/auto/cache/rate-limit/url-sanitize)`,
    );
  } finally {
    await client.close();
    mock.server.close();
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
