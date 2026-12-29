import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { downloadBatch, planBatch } from "../index.js";

const links = ["a", "A", "B", "C", "D"].map(id => "https://example.org/" + id);
const folder = async t => {
  const dir = await mkdtemp(join(tmpdir(), "queue-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
const complete = (id, credits = 3) => Response.json({
  success: true, credits_used: credits,
  data: { job_id: id, status: "done", filename: "same.mp4", download_url: "https://media.test/" + id },
});
const response = (fn, file = url => new Response("Video " + url)) => async (url, opts) => {
  if (url.startsWith("https://media.test/")) {
    assert.equal(opts.headers.Authorization, undefined);
    return file(url);
  }
  assert.equal(opts.headers.Authorization, "Bearer fake-key");
  assert.ok(opts.headers["Idempotency-Key"]);
  return fn(JSON.parse(opts.body), opts.headers);
};
const run = (urls, dir, fetchImpl, more = {}) => downloadBatch(urls, {
  outputDir: dir, apiKey: "fake-key", sleepImpl: async () => {}, fetchImpl, ...more,
});

test("preview and run preserve case and extra arguments but fold plain YouTube aliases", () => {
  const id = "jNQXAC9IVRw";
  const urls = ["https://youtu.be/" + id, "https://www.youtube.com/shorts/" + id,
    "https://youtube.com/watch?v=" + id, "https://youtu.be/" + id + "?t=8", ...links];
  const plan = planBatch(urls, { format: "m4a" });
  assert.equal(plan.total, 7);
  assert.equal(plan.maxNewCredits, 14);
  assert.equal(plan.availableCredits, null);
  assert.throws(() => planBatch(urls, { format: "mp5" }));
  assert.throws(() => planBatch(["https://name:secret@example.com"]));
  assert.throws(() => planBatch(urls, { maxCredits: NaN }));
});

test("the folder controls concurrent spending, even after restart, new inputs and a change of format", async t => {
  const dir = await folder(t);
  let calls = 0;
  const fetch = response(({ format }) => complete("job-" + (++calls), format === "mp4" ? 3 : 2));
  const first = await run(links, dir, fetch, { maxCredits: 7 });
  assert.deepEqual([first.succeeded, first.creditsUsed, first.paused, first.reason, calls], [2, 6, 3, "budget", 2]);
  assert.notEqual(first.results[0].savedPath, first.results[1].savedPath);
  const bytes = await readFile(first.results[0].savedPath, "utf8");
  const next = await run([...links].reverse(), dir, fetch, { maxCredits: 9 });
  assert.deepEqual([next.succeeded, next.creditsUsed, next.paused, calls], [3, 3, 2, 3]);
  assert.equal(await readFile(first.results[0].savedPath, "utf8"), bytes);
  const sound = await run(links, dir, fetch, { maxCredits: 13, format: "mp3" });
  assert.deepEqual([sound.succeeded, sound.creditsUsed, sound.paused, calls], [2, 4, 3, 5]);
  assert.equal(planBatch(links, { outputDir: dir, maxCredits: 14 }).availableCredits, 1);
  for (const name of await readdir(join(dir, ".suprsonic-downloads"))) {
    const text = await readFile(join(dir, ".suprsonic-downloads", name), "utf8");
    assert.doesNotMatch(text, /media.test|example.org|fake-key/);
  }
});

test("one 402 stops the queue with its checkout address. After top-up saved files are skipped", async t => {
  const dir = await folder(t);
  const seen = [];
  const payment = "https://suprsonic.ai/get-api-key?buy_pack=starter_500";
  const fetch = response(({ url }) => {
    seen.push(url);
    if (seen.length === 2) return Response.json({ detail: { title: "Not enough credits", payment_url: payment } }, { status: 402 });
    return complete("job-" + seen.length);
  });
  const first = await run(links, dir, fetch, { concurrency: 1 });
  assert.deepEqual([first.succeeded, first.paused, first.paymentUrl, seen.length], [1, 4, payment, 2]);
  const next = await run(links, dir, fetch, { maxCredits: 15 });
  assert.deepEqual([next.succeeded, next.creditsUsed, next.paused, next.availableCredits], [5, 12, 0, 0]);
  assert.deepEqual(seen, [...links.slice(0, 2), ...links.slice(1)]);
});

test("truncated files are never published, and the original job recovers the paid file at zero remaining budget", async t => {
  const dir = await folder(t);
  const bodies = [];
  const fetch = response(body => {
    bodies.push(body);
    return complete("paid", body.job_id ? 0 : 3);
  }, () => bodies.length === 1 ? new Response("bad", { headers: { "content-length": 200 } }) : new Response("good"));
  const one = [links[0]];
  const first = await run(one, dir, fetch, { maxCredits: 3 });
  assert.equal(first.creditsUsed, 3);
  assert.equal(first.results[0].status, "unsaved");
  assert.deepEqual(await readdir(dir), [".suprsonic-downloads"]);
  const next = await run(one, dir, fetch, { maxCredits: 3 });
  assert.equal(next.creditsUsed, 0);
  assert.equal(await readFile(next.results[0].savedPath, "utf8"), "good");
  assert.deepEqual(bodies[1], { job_id: "paid" });
  await unlink(next.results[0].savedPath);
  assert.equal((await run(one, dir, fetch, { maxCredits: 3 })).succeeded, 1);
  assert.deepEqual(bodies[2], { job_id: "paid" });
});

test("a lost answer reuses its key, but each processing check has a distinct key", async t => {
  const dir = await folder(t);
  const keys = [];
  const fetch = response((body, headers) => {
    keys.push(headers["Idempotency-Key"]);
    if (keys.length === 1) throw new Error("Dropped");
    if (keys.length === 2) return Response.json({ success: true, data: { status: "processing", job_id: "queued" } });
    assert.equal(body.job_id, "queued");
    return complete("queued");
  });
  const first = await run(links, dir, fetch, { maxCredits: 3 });
  assert.equal(first.availableCredits, 0);
  const resumed = await run(links, dir, fetch, { maxCredits: 3 });
  assert.equal(resumed.succeeded, 1);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[1], keys[2]);
});

test("a refusal releases a reservation, even when the remaining workers have no room", async t => {
  const dir = await folder(t);
  let n = 0;
  const fetch = response(() => ++n === 1 ? Response.json({ success: false, error: "Private" }, { status: 400 }) : complete("ok"));
  const result = await run(links, dir, fetch, { maxCredits: 3 });
  assert.deepEqual([result.failed, result.succeeded, result.paused, result.creditsUsed], [1, 1, 3, 3]);
});

test("a second writer cannot race the first, and a modified output file is protected", async t => {
  const dir = await folder(t);
  const first = await run([links[0]], dir, response(async () => {
    await assert.rejects(run(links, dir, response(() => complete("never"))), /in use/);
    return complete("paid");
  }));
  const file = first.results[0].savedPath;
  await writeFile(file, "changed");
  const second = await run([links[0]], dir, response(() => complete("second")));
  assert.equal(second.results[0].status, "blocked");
  assert.equal(await readFile(file, "utf8"), "changed");
});

test("CLI accepts true zero limits, rejects typos and makes no debit on a dry run", async t => {
  const dir = await folder(t);
  const command = (...opts) => spawnSync(process.execPath, ["bin/cli.js", "--out", dir, ...opts],
    { input: links.join("\n"), encoding: "utf8", env: { XDG_CONFIG_HOME: dir } });
  assert.equal(command("-", "--dry-run", "--format", "mp3").status, 0);
  assert.equal(command("-", "--max-credit", "0").status, 1);
  const limited = command("-", "--max-credits", "0");
  assert.equal(limited.status, 1);
  assert.match(limited.stdout, /5 paused/);
});

test("an in-flight 409 is ambiguous and a replayed receipt is not a new debit", async t => {
  const dir = await folder(t);
  const keys = [];
  const replies = response((_, headers) => {
    keys.push(headers["Idempotency-Key"]);
    if (keys.length === 1) return Response.json({ success: false, error: "Still running" }, { status: 409 });
    const paid = complete("paid");
    paid.headers.set("Idempotent-Replayed", "true");
    return paid;
  });
  const a = await run(links, dir, replies, { maxCredits: 3 });
  assert.equal(a.availableCredits, 0);
  assert.equal(planBatch(links, { outputDir: dir }).reservedCredits, 3);
  assert.equal((await run(links, dir, replies, { maxCredits: 0 })).paused, 5);
  const b = await run(links, dir, replies, { maxCredits: 3 });
  assert.deepEqual([b.succeeded, b.creditsUsed, b.availableCredits, keys.length], [1, 0, 0, 2]);
  assert.equal(keys[0], keys[1]);
});

test("a stale unconfirmed start does not turn into a second purchase", async t => {
  const dir = await folder(t);
  const journal = join(dir, ".suprsonic-downloads");
  const one = [links[0]];
  await run(one, dir, response(() => { throw new Error("Dropped"); }));
  const file = join(journal, (await readdir(journal))[0]);
  const receipt = JSON.parse(await readFile(file, "utf8"));
  receipt.started = 0;
  await writeFile(file, JSON.stringify(receipt));
  let posts = 0;
  const result = await run(one, dir, response(() => complete(String(posts++))));
  assert.equal(posts, 0);
  assert.equal(result.results[0].status, "blocked");
});

test("a CSV from a different run stays untouched and a partial paid response is reported", async t => {
  const dir = await folder(t);
  const original = join(dir, "report.csv");
  await writeFile(original, "original");
  const result = await run([links[0]], dir, response(() => complete("paid"), () => new Response(null, { status: 503 })),
    { writeReport: true });
  assert.equal(await readFile(original, "utf8"), "original");
  assert.notEqual(result.reportPath, original);
  assert.equal(result.creditsUsed, 3);
  assert.match(await readFile(result.reportPath, "utf8"), /unsaved,,,,3,/);
});
