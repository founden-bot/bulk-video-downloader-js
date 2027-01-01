import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  downloadBatch, downloadVideo, expandList, extractUrls, freeCreditsStep, openInBrowser, savedKey, signIn, waitForFreeCredits,
} from "../index.js";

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
    await assert.rejects(signIn({ say() {}, fetchImpl: async () => new Response("<!DOCTYPE html>") }), /Make a key here instead: https/);
    assert.equal(savedKey(), "");
  }));

test("the sign-in page opens by itself where the person sits, and its link is shown either way", () =>
  onAFreshMachine(async () => {
    for (const [opens, words] of [[true, /Your browser opens this page/], [false, /^Open this link on any device/]]) {
      const said = [];
      const got = [];
      await signIn({
        say: (line) => said.push(line), sleep: async () => {}, fetchImpl: answers({ access_token: "omk_test" }),
        open: async (link) => { got.push(link); return opens; },
      });
      assert.deepEqual(got, [asked.verification_uri_complete]);
      assert.match(said[0], words);
      assert.match(said[0], /app\/connect\?code=ABCD-EFGH/);
    }
  }));

test("a browser is opened only on a machine that has one, with a web address and nothing else", async () => {
  const calls = [];
  const run = (...call) => {
    calls.push(call.slice(0, 2));
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => child.emit(call[0] === "xdg-open" ? "error" : "spawn", new Error("none")));
    return child;
  };
  const link = "https://suprsonic.ai/app/connect?code=A";
  assert.equal(await openInBrowser(link, { env: {}, platform: "darwin", run }), true);
  assert.equal(await openInBrowser(link, { env: {}, platform: "win32", run }), true);
  assert.equal(await openInBrowser(link, { env: { DISPLAY: ":0" }, platform: "linux", run }), false, "no opener installed");
  assert.deepEqual(calls, [["open", [link]], ["rundll32", ["url.dll,FileProtocolHandler", link]], ["xdg-open", [link]]]);
  for (const [address, env, platform] of [
    [link, { SSH_CONNECTION: "1" }, "darwin"], [link, {}, "linux"], ["file:///etc/passwd", {}, "darwin"], ["-a Mail", {}, "darwin"],
  ]) assert.equal(await openInBrowser(address, { env, platform, run }), false);
  assert.equal(calls.length, 3);
});

const unconfirmed = { credits: 0, balance_usd: 0, welcome_credits: { status: "confirm_email", credits: 25, email: "ada@acme.io", action_url: "https://suprsonic.ai/app/api" } };
const accounts = (...list) => async (url, init) => {
  assert.equal(String(url), "https://suprsonic.ai/v1/account");
  assert.equal(init.headers.Authorization, "Bearer omk_test");
  const next = list.length > 1 ? list.shift() : list[0];
  if (next instanceof Error) throw next;
  return new Response(JSON.stringify({ data: next }));
};

test("a new account is told which email to open, once, and goes on when its free credits are there", async () => {
  const said = [];
  const waits = [];
  const arrived = await waitForFreeCredits({
    apiKey: "omk_test", say: (line) => said.push(line), sleep: async (ms) => waits.push(ms), personal: true,
    fetchImpl: accounts(unconfirmed, new Error("dropped"), unconfirmed, { credits: 25 }),
  });
  assert.equal(arrived, true);
  assert.equal(said.length, 2);
  assert.match(said[0], /in our email to ada@acme\.io: "Confirm your email", from support@suprsonic\.ai.*spam/);
  assert.equal(said[1], "25 credits are there.");
  assert.equal(waits.length, 3);
});

test("nobody waits who has credits, whose account cannot be read, or whose credits come tomorrow", async () => {
  const quiet = { apiKey: "omk_test", sleep: async () => assert.fail("no wait") };
  const none = () => assert.fail("nothing to say");
  assert.equal(await waitForFreeCredits({ ...quiet, say: none, fetchImpl: accounts({ credits: 300 }) }), true);
  assert.equal(await waitForFreeCredits({ ...quiet, say: none, fetchImpl: accounts(new Error("offline")) }), true);
  const said = [];
  const held = { credits: 0, welcome_credits: { status: "held", credits: 25 } };
  assert.equal(await waitForFreeCredits({ ...quiet, say: (line) => said.push(line), fetchImpl: accounts(held) }), false);
  assert.match(said[0], /arrive tomorrow/);
  assert.equal(await waitForFreeCredits({ apiKey: "omk_test", say() {}, sleep: async () => {}, minutes: 1, fetchImpl: accounts(unconfirmed) }), false);
});

test("the address of an account is shown to a person at a terminal alone", async () => {
  const step = (personal) => freeCreditsStep({ apiKey: "omk_test", personal, fetchImpl: accounts(unconfirmed) });
  assert.match(await step(true), /ada@acme\.io/);
  assert.doesNotMatch(await step(false), /ada@acme\.io/);
  assert.equal(await freeCreditsStep({ apiKey: "omk_test", fetchImpl: accounts({ credits: 12 }) }), "");
});
