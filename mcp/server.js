#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { parseArgs } from "node:util";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { downloadBatch, planBatch, savedKey } from "bulk-video-downloader";

const { values } = parseArgs({ options: {
  out: { type: "string" }, "max-credits": { type: "string" }, help: { type: "boolean" },
} });
const outputDir = values.out ?? process.env.SUPRSONIC_DOWNLOAD_DIR;
const allowance = values["max-credits"] ?? process.env.SUPRSONIC_MAX_CREDITS;
const maxCredits = Number(allowance);
if (values.help || !outputDir || !isAbsolute(outputDir) || !allowance?.trim()
    || !Number.isSafeInteger(maxCredits) || maxCredits < 0) {
  console.error("Usage: bulk-video-downloader-mcp --out /absolute/path/to/videos --max-credits N");
  process.exit(values.help ? 0 : 1);
}

const { name, version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const server = new McpServer({ name, version }, {
  instructions: "Save media the user has rights to in the configured folder. Show the planned cost before starting a list. " +
    "Ask for approval if the user has not already authorized that spend. The folder and its cumulative credit limit are set by its owner.",
});
const text = data => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
const failure = message => ({ ...text({ error: message }), isError: true });
const local = { readOnlyHint: true, openWorldHint: false };
let plan;
let task;
const current = () => task?.state === "running" || task?.state === "stopping";
const withKey = () => Boolean(process.env.SUPRSONIC_API_KEY?.trim() || savedKey());
const connect = "Run npx bulk-video-downloader login in your terminal, then start again. Keep the key out of chat.";

server.registerTool("plan_downloads", {
  description: "Preview a list of public video URLs locally for free. Returns the cost, folder allowance, files already present and a plan ID. Accepts individual videos, not playlists.",
  annotations: local,
  inputSchema: {
    urls: z.array(z.string().url()).min(1),
    format: z.enum(["mp4", "mp3", "m4a"]).default("mp4"),
    quality: z.enum(["360", "480", "720", "1080", "best"]).default("720"),
  },
}, async ({ urls, format, quality }) => {
  if (current()) return failure("A batch is active. Check download_status first.");
  const options = { outputDir, maxCredits, format, quality };
  const { urls: unique, ...estimate } = planBatch(urls, options);
  plan = { id: randomUUID(), urls: unique, options };
  return text({ ...estimate, planId: plan.id, format, quality, outputDir, maxCredits, signIn: withKey() ? null : connect });
});

function status() {
  const { state, total, finished, saved, creditsUsed, reason, paymentUrl, reportPath, error, id } = task;
  return { planId: id, state, total, finished, saved, creditsUsed, reason, paymentUrl, reportPath, error, outputDir };
}

server.registerTool("save_downloads", {
  description: "After approval, save the previewed list as local files within the configured budget. Returns at once. Check download_status. After adding credits or reconnecting, preview the same URLs and run the new plan to resume.",
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  inputSchema: { planId: z.string().uuid() },
}, async ({ planId }) => {
  if (task?.id === planId) return text(status());
  if (!plan || plan.id !== planId) return failure("Preview this list first. Only the latest preview can start.");
  if (current()) return failure("A batch is active.");
  if (!withKey()) return failure(connect);
  const { urls, options } = plan;
  const controller = new AbortController();
  task = { id: planId, controller, state: "running", total: urls.length, finished: 0, saved: 0, creditsUsed: 0 };
  task.done = downloadBatch(urls, {
    ...options, signal: controller.signal, agent: name + "/" + version, writeReport: true,
    onResult: item => {
      if (item.status !== "paused") task.finished++;
      if (item.ok) task.saved++;
      task.creditsUsed += item.creditsUsed;
    },
  }).then(result => {
    task.state = result.reason ? "paused" : result.failed ? "incomplete" : "done";
    task.reason = result.reason;
    task.paymentUrl = result.paymentUrl;
    task.reportPath = result.reportPath;
    task.files = result.results.map(({ url, status, savedPath, creditsUsed, error }) => ({ url, status, savedPath, creditsUsed, error }));
  }).catch(error => {
    task.state = "failed";
    task.error = error.message;
  });
  return text(status());
});

server.registerTool("download_status", {
  description: "Check progress for the latest download. Once stopped or done, use offset and count for individual file paths or errors. A credits pause includes the account's top-up link.",
  annotations: local,
  inputSchema: { offset: z.number().int().nonnegative().default(0), count: z.number().int().nonnegative().optional() },
}, async ({ offset, count }) => {
  if (!task) return text({ state: "idle" });
  return text({ ...status(), ...(count && task.files ? { files: task.files.slice(offset, offset + count) } : {}) });
});

server.registerTool("stop_downloads", {
  description: "Stop this batch. The folder keeps finished files and receipts. Requests already sent can still complete on the server.",
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  inputSchema: { planId: z.string().uuid() },
}, async ({ planId }) => {
  if (!task || task.id !== planId) return failure("No such active batch.");
  if (current()) {
    task.state = "stopping";
    task.controller.abort();
  }
  return text(status());
});

const close = () => task?.controller.abort();
process.once("SIGINT", () => { close(); void server.close(); });
process.once("SIGTERM", () => { close(); void server.close(); });
process.stdin.once("end", close);
await server.connect(new StdioServerTransport());
