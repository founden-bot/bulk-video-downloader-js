import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { downloadBatch, expandList, extractUrls } from "../index.js";

test("extractUrls deduplicates links from CSV, JSON, and prose", () => {
  const urls = extractUrls(
    `row1,"https://www.youtube.com/watch?v=jNQXAC9IVRw"\n` +
      `row2,https://x.com/SpaceX/status/1845442658397049011.\n` +
      `dup https://www.youtube.com/watch?v=jNQXAC9IVRw`,
  );
  assert.deepEqual(urls, [
    "https://www.youtube.com/watch?v=jNQXAC9IVRw",
    "https://x.com/SpaceX/status/1845442658397049011",
  ]);
});

test("downloadBatch processes URLs concurrently, isolates failures, and writes report.csv", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bulk-vdl-"));
  const fetchImpl = async (url, init = {}) => {
    if (String(url).endsWith("/v1/video/download")) {
      const body = JSON.parse(init.body);
      if (body.url.includes("private")) {
        return new Response(JSON.stringify({ success: false, error: { message: "Video is private" } }), { status: 400 });
      }
      return new Response(
        JSON.stringify({
          success: true,
          credits_used: 3,
          data: {
            status: "done",
            download_url: "https://files.test/ok.mp4",
            filename: "ok.mp4",
            title: "Me at the zoo",
            duration_seconds: 19,
          },
        }),
        { status: 200 },
      );
    }
    return new Response("VIDEOBYTES", { status: 200 });
  };

  try {
    const batch = await downloadBatch(
      [
        "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        "https://www.youtube.com/watch?v=private0000",
      ],
      {
        apiKey: "omk_test",
        outputDir: dir,
        concurrency: 2,
        writeReport: true,
        fetchImpl,
        sleepImpl: async () => {},
      },
    );
    assert.equal(batch.total, 2);
    assert.equal(batch.succeeded, 1);
    assert.equal(batch.failed, 1);
    assert.equal(batch.creditsUsed, 3);
    assert.equal(await readFile(batch.results[0].savedPath, "utf8"), "VIDEOBYTES");
    const csv = await readFile(batch.reportPath, "utf8");
    assert.match(csv, /Me at the zoo/);
    assert.match(csv, /Video is private/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("expandList calls /v1/video/captions/list without requiring an API key", async () => {
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({
        success: true,
        data: {
          url: "https://www.youtube.com/@NASA",
          title: "NASA",
          videos: [{ id: "abc12345678", url: "https://www.youtube.com/watch?v=abc12345678", title: "Launch" }],
        },
      }),
    );
  const list = await expandList("https://www.youtube.com/@NASA", { fetchImpl });
  assert.equal(list.title, "NASA");
  assert.equal(list.videos.length, 1);
});
