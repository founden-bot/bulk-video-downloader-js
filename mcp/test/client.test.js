import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const local = path => fileURLToPath(new URL(path, import.meta.url));
const dirFor = async t => {
  const dir = await mkdtemp(join(tmpdir(), "mcp-media-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
async function connect(t, dir, { funded = false, credits = "6", key = true } = {}) {
  const c = new Client({ name: "test-client", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", local("./fixture.js"), local("../server.js"), "--out", dir, "--max-credits", credits],
    env: { XDG_CONFIG_HOME: dir, SUPRSONIC_API_KEY: key ? "fixture" : "", FUNDED: funded ? "1" : "", TEST_RECEIPTS: join(dir, "calls") },
  });
  t.after(() => c.close());
  await c.connect(transport);
  const { tools } = await c.listTools();
  assert.equal(tools.length, 4);
  for (const { inputSchema } of tools) {
    for (const field of ["apiKey", "outputDir", "maxCredits", "baseUrl"]) assert.ok(!(field in inputSchema.properties));
  }
  const call = async (name, args) => {
    const response = await c.callTool({ name, arguments: args });
    return JSON.parse(response.content[0].text);
  };
  async function finish() {
    let result;
    do {
      result = await call("download_status", { count: 10 });
    } while (result.state === "running" || result.state === "stopping");
    return result;
  }
  return { call, finish, close: () => c.close() };
}
const urls = ["https://example.org/a", "https://example.org/b", "https://example.org/c"];

test("preview, enforce configured limit despite tool arguments, report saved files and survive reconnect", { timeout: 10000 }, async t => {
  const dir = await dirFor(t);
  const client = await connect(t, dir);
  const plan = await client.call("plan_downloads", { urls: [...urls, urls[0]], maxCredits: 99, outputDir: "/other" });
  assert.equal(plan.maxNewCredits, 9);
  assert.equal(plan.availableCredits, 6);
  assert.equal(plan.outputDir, dir);
  const start = await client.call("save_downloads", { planId: plan.planId });
  assert.equal(start.state, "running");
  const result = await client.finish();
  assert.deepEqual([result.state, result.saved, result.creditsUsed, result.reason], ["paused", 2, 6, "budget"]);
  assert.match(await readFile(result.files[0].savedPath, "utf8"), /files.test\/a/);
  assert.equal((await client.call("save_downloads", { planId: plan.planId })).state, "paused");
  await client.close();
  const next = await connect(t, dir, { credits: "9" });
  const again = await next.call("plan_downloads", { urls });
  assert.equal(again.maxNewCredits, 3);
  assert.equal(again.saved, 2);
  await next.call("save_downloads", { planId: again.planId });
  const final = await next.finish();
  assert.equal(final.state, "done");
  assert.equal(final.creditsUsed, 3);
  assert.equal(await readFile(join(dir, "calls"), "utf8"), "a\nb\nc\n");
});

test("audio credit shortage recovers through the supplied checkout link with only unsaved items", { timeout: 10000 }, async t => {
  const dir = await dirFor(t);
  const params = { urls: [urls[0], "https://example.org/empty"], format: "mp3" };
  const client = await connect(t, dir);
  const plan = await client.call("plan_downloads", params);
  assert.equal(plan.maxNewCredits, 4);
  await client.call("save_downloads", { planId: plan.planId });
  const result = await client.finish();
  assert.equal(result.reason, "credits");
  assert.match(result.paymentUrl, /buy_pack=/);
  await client.close();
  const next = await connect(t, dir, { funded: true });
  const again = await next.call("plan_downloads", params);
  await next.call("save_downloads", { planId: again.planId });
  const final = await next.finish();
  assert.deepEqual([final.saved, final.creditsUsed, final.state], [2, 2, "done"]);
  assert.equal(await readFile(join(dir, "calls"), "utf8"), "a\nempty\nempty\n");
});

test("preview without credentials is free and cancelled work stops", { timeout: 10000 }, async t => {
  const dir = await dirFor(t);
  const client = await connect(t, dir, { key: false });
  const plan = await client.call("plan_downloads", { urls });
  assert.match(plan.signIn, /login/);
  const denied = await client.call("save_downloads", { planId: plan.planId });
  assert.match(denied.error, /login/);
  await assert.rejects(readFile(join(dir, "calls")), { code: "ENOENT" });
  await client.close();
  const next = await connect(t, dir);
  const { planId } = await next.call("plan_downloads", { urls: ["https://example.org/long"] });
  await next.call("save_downloads", { planId });
  await next.call("stop_downloads", { planId });
  assert.equal((await next.finish()).reason, "cancelled");
});
