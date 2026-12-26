import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { downloadBatch, downloadVideo, expandList, extractUrls, savedKey, signIn } from "../index.js";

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

/** Runs `work` on a machine of its own: no key set, and a config folder nobody else reads. */
async function onAFreshMachine(work) {
  const dir = await mkdtemp(join(tmpdir(), "bulk-vdl-key-"));
  const before = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, SUPRSONIC_API_KEY: process.env.SUPRSONIC_API_KEY };
  process.env.XDG_CONFIG_HOME = dir;
  delete process.env.SUPRSONIC_API_KEY;
  try {
    await work(dir);
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(dir, { recursive: true, force: true });
  }
}

const asked = {
  device_code: "d", user_code: "ABCD-EFGH", verification_uri_complete: "https://suprsonic.ai/app/connect?code=ABCD-EFGH",
  expires_in: 900, interval: 5, token_endpoint: "https://suprsonic.ai/v1/oauth/token", grant_type: "urn:g",
};
const answers = (...list) => async (url, init) => {
  if (String(url).endsWith("/v1/oauth/device")) return new Response(JSON.stringify(asked));
  assert.equal(new URLSearchParams(init.body).get("device_code"), "d");
  const next = list.shift();
  if (next instanceof Error) throw next;
  return new Response(JSON.stringify(next), { status: next.access_token ? 200 : 400 });
};

test("signIn shows the link, waits through a dropped connection, and keeps the key for its owner alone", () =>
  onAFreshMachine(async (dir) => {
    const said = [];
    const waits = [];
    const key = await signIn({
      say: (words) => said.push(words),
      sleep: async (ms) => waits.push(ms),
      fetchImpl: answers({ error: "authorization_pending" }, new Error("dropped"), { error: "slow_down" }, { access_token: "omk_test" }),
    });
    assert.equal(key, "omk_test");
    assert.match(said[0], /app\/connect\?code=ABCD-EFGH/);
    assert.deepEqual(waits, [5000, 5000, 5000, 10000]);
    assert.equal(savedKey(), "omk_test");
    assert.equal((await stat(join(dir, "suprsonic", "key"))).mode & 0o777, 0o600);
    let sent = "";
    await downloadVideo("https://youtu.be/x", {
      fetchImpl: async (_url, init) => {
        sent = init.headers.Authorization;
        return new Response(JSON.stringify({ success: true, data: { status: "completed", download_url: "https://f/x.mp4" }, credits_used: 3 }));
      },
    });
    assert.equal(sent, "Bearer omk_test");
  }));

test("without a key a download says how to get one, and a refused sign-in keeps nothing", () =>
  onAFreshMachine(async () => {
    await assert.rejects(downloadVideo("https://youtu.be/x", { fetchImpl: async () => new Response("{}") }), /bulk-video-downloader login/);
    await assert.rejects(signIn({ say() {}, sleep: async () => {}, fetchImpl: answers({ error: "access_denied" }) }), /Nobody allowed/);
    assert.equal(savedKey(), "");
  }));
