// Process-local transport for the integration test. Nothing leaves the machine.
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";

globalThis.fetch = async (url, opts) => {
  if (url.startsWith("https://files.test/")) {
    assert.equal(opts.headers.Authorization, undefined);
    return new Response("contents of " + url);
  }
  assert.equal(url, "https://suprsonic.ai/v1/video/download");
  assert.match(opts.headers["User-Agent"], /^bulk-video-downloader-mcp\//);
  assert.equal(opts.headers.Authorization, "Bearer fixture");
  assert.ok(opts.headers["Idempotency-Key"]);
  const body = JSON.parse(opts.body);
  const id = new URL(body.url).pathname.slice(1);
  appendFileSync(process.env.TEST_RECEIPTS, id + "\n");
  if (id === "empty" && !process.env.FUNDED) {
    return Response.json({ success: false, error: {
      title: "Not enough credits", payment_url: "https://suprsonic.ai/get-api-key?buy_pack=starter_500",
    } }, { status: 402 });
  }
  if (id === "long") return new Promise((resolve, reject) => {
    opts.signal.addEventListener("abort", () => reject(new Error("cancelled")));
  });
  return Response.json({ success: true, credits_used: body.format === "mp4" ? 3 : 2,
    data: { status: "done", job_id: "job_" + id, filename: "same.mp4", download_url: "https://files.test/" + id } });
};
