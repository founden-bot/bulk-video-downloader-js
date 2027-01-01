/**
 * Bulk video downloader for Node.js (YouTube, TikTok, Instagram Reels, Facebook, X/Twitter, Vimeo, and 1,000+ sites).
 * Zero runtime dependencies: runs on Node 18+ fetch with concurrent worker pools, channel/playlist expansion,
 * automatic polling, CSV report export, and no cookies, ffmpeg, or proxies required on your server.
 */

import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { link, mkdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import { lockDirectory, prepare } from "./queue.js";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const VERSION = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
export const DEFAULT_BASE_URL = "https://suprsonic.ai";
export const KEY_URL =
  "https://suprsonic.ai/get-api-key?utm_source=bulk-video-downloader-js&utm_medium=npm";

const USER_AGENT = `bulk-video-downloader-js/${VERSION}`;
const URL_PATTERN = /https?:\/\/[^\s"'<>`,;)\]]+/gi;

/** Where a sign-in keeps the key of this machine: one file for all of Suprsonic's tools. */
export function keyFile() {
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "suprsonic", "key");
}

/** The key an earlier sign-in left on this machine, or an empty string. */
export function savedKey() {
  try {
    return readFileSync(keyFile(), "utf8").trim();
  } catch {
    return "";
  }
}

function saveKey(key) {
  const path = keyFile();
  const fresh = `${path}.${process.pid}`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(fresh, `${key}\n`, { mode: 0o600 }); // its owner's alone, and put in place whole
  renameSync(fresh, path);
  return path;
}

function resolveKey(apiKey) {
  const key = (apiKey ?? process.env.SUPRSONIC_API_KEY ?? "").trim() || savedKey();
  if (!key) {
    throw new Error(
      `No Suprsonic key. Run "npx bulk-video-downloader login" (it shows a link and keeps the key on this machine), ` +
        `or set SUPRSONIC_API_KEY. 25 free credits, no card: ${KEY_URL}`,
    );
  }
  return key;
}

/**
 * Whether a browser on this machine took the link. Over SSH the person's own browser is on another machine, and a Linux
 * machine without a screen has none to show it in.
 */
export async function openInBrowser(link, { env = process.env, platform = process.platform, run = spawn } = {}) {
  if (env.SSH_CONNECTION || env.SSH_TTY || (platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY)) return false;
  let page;
  try {
    page = new URL(link);
  } catch {
    return false;
  }
  if (page.protocol !== "https:") return false;
  const [command, ...args] = { darwin: ["open"], win32: ["rundll32", "url.dll,FileProtocolHandler"] }[platform] ?? ["xdg-open"];
  return new Promise((done) => {
    try {
      const child = run(command, [...args, page.href], { stdio: "ignore", detached: true });
      child.once("error", () => done(false));
      child.once("spawn", () => {
        child.unref();
        done(true);
      });
    } catch {
      done(false);
    }
  });
}

/**
 * A key for the person at this terminal with nothing to copy: they open the link `say` shows, on any device, and allow it
 * (OAuth's device grant, RFC 8628). The key is kept on this machine and returned; throws when nobody allowed it. `open`
 * (such as openInBrowser) gets the link too and answers whether it took it.
 */
export async function signIn({
  say = console.log,
  open = null,
  baseUrl,
  fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
} = {}) {
  const ask = async (url, fields) => {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": USER_AGENT },
      body: new URLSearchParams(fields).toString(),
    });
    return response.json();
  };
  // No connection, or a page where the answer should be: the message below says what to do instead.
  const asked = await ask(`${normalizeBase(baseUrl)}/v1/oauth/device`, { client_id: "bulk-video-downloader-js" }).catch(() => null);
  if (!asked?.verification_uri_complete) {
    throw new Error(`Suprsonic could not start a sign-in. Make a key here instead: ${KEY_URL}`);
  }
  const opened = open ? await open(asked.verification_uri_complete) : false;
  say(
    (opened
      ? "Your browser opens this page. Allow it there, and this goes on by itself. On another device, open the same link:"
      : "Open this link on any device and allow it, and this goes on by itself:") +
      `\n\n  ${asked.verification_uri_complete}\n\n` +
      `It shows the code ${asked.user_code}. A new account gets 25 free credits, no card. ` +
      `Waiting ${Math.floor(asked.expires_in / 60)} minutes at most.`,
  );
  let pause = asked.interval || 5;
  for (let waited = 0; waited < asked.expires_in; waited += pause) {
    await sleep(pause * 1000);
    // A connection that drops while somebody signs in is no answer.
    const answer = await ask(asked.token_endpoint, { grant_type: asked.grant_type, device_code: asked.device_code }).catch(() => null);
    if (answer?.access_token) {
      say(`Signed in. The key is kept in ${saveKey(answer.access_token)}`);
      return answer.access_token;
    }
    if (answer?.error === "slow_down") pause += 5;
    else if (answer?.error && answer.error !== "authorization_pending") break;
  }
  throw new Error(`Nobody allowed the sign-in. Run it again, or make a key here: ${KEY_URL}`);
}

/** The account a key belongs to (GET /v1/account, free), or null when it cannot be read now. */
async function readAccount({ apiKey, baseUrl, fetchImpl = globalThis.fetch } = {}) {
  try {
    const response = await fetchImpl(`${normalizeBase(baseUrl)}/v1/account`, {
      headers: { Authorization: `Bearer ${resolveKey(apiKey)}`, "User-Agent": USER_AGENT },
    });
    return response.ok ? ((await response.json()).data ?? null) : null;
  } catch {
    return null;
  }
}

/**
 * What an account that signed up by email does before its free credits are there, or an empty string when nothing is left
 * to do. `personal`: whether its address may be shown, which is for the person at the terminal alone.
 */
function confirmStep(account, personal) {
  const free = account?.welcome_credits ?? {};
  if (account?.credits > 0 || account?.balance_usd > 0) return "";
  const credits = free.credits || 25;
  if (free.status === "held") return `Your email is confirmed. Your ${credits} free credits arrive tomorrow (UTC).`;
  if (free.status !== "confirm_email") return "";
  return (
    `Your ${credits} free credits arrive once you click the link in our email${personal && free.email ? ` to ${free.email}` : ""}: ` +
    `"Confirm your email", from support@suprsonic.ai. It can be in your spam or junk folder.\n` +
    `Not there? Send it again from ${free.action_url || "https://suprsonic.ai/app/api"}`
  );
}

/**
 * What is left to do before this account's free credits arrive, in words for the person at the terminal; an empty string
 * when nothing is, or when the account cannot be read now.
 */
export async function freeCreditsStep({ apiKey, baseUrl, fetchImpl, personal = Boolean(process.stderr.isTTY) } = {}) {
  return stripVTControlCharacters(confirmStep(await readAccount({ apiKey, baseUrl, fetchImpl }), personal));
}

/**
 * A new account made with an email address has no credits until that address is confirmed, and its first download would be
 * refused. This says which email to open and returns once the credits are there: true when nothing is left to wait for,
 * false when they did not come within `minutes`, or come tomorrow.
 */
export async function waitForFreeCredits({
  say = console.log,
  apiKey,
  baseUrl,
  fetchImpl,
  minutes = 15,
  personal,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
} = {}) {
  let told = false;
  for (let waited = 0; waited < minutes * 60; waited += 10) {
    const account = await readAccount({ apiKey, baseUrl, fetchImpl });
    if (!account && !told) return true; // the download itself says what is missing
    if (account) {
      const step = confirmStep(account, personal ?? Boolean(process.stderr.isTTY));
      if (!step) {
        if (told && account.credits) say(`${account.credits} credits are there.`);
        return true;
      }
      if (account.welcome_credits.status !== "confirm_email") {
        say(stripVTControlCharacters(step));
        return false;
      }
      if (!told) say(stripVTControlCharacters(`${step}\nThis goes on by itself after that, for ${minutes} minutes at most.`));
      told = true;
    }
    await sleep(10_000);
  }
  return false;
}

function normalizeBase(baseUrl) {
  return (baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
}

/**
 * Extract unique HTTP(S) video URLs from any text, CSV, JSON, or newline-delimited list.
 */
export function extractUrls(text) {
  const seen = new Set();
  const matches = String(text ?? "").match(URL_PATTERN) ?? [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?]+$/, "");
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
    }
  }
  return [...seen];
}

async function postJson(endpoint, body, { apiKey, baseUrl, fetchImpl = globalThis.fetch, authRequired = true, requestKey, signal, agent = USER_AGENT } = {}) {
  const headers = {
    "Content-Type": "application/json",
    "User-Agent": agent,
  };
  if (requestKey) headers["Idempotency-Key"] = requestKey;
  if (authRequired) {
    headers.Authorization = `Bearer ${resolveKey(apiKey)}`;
  }
  const url = `${normalizeBase(baseUrl)}${endpoint}`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal,
    redirect: "error",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.success) {
    const err = payload?.error ?? payload?.detail ?? payload ?? {};
    const errObj = typeof err === "object" && err !== null ? err : { message: String(err) };
    const baseMsg = String(errObj.message || errObj.detail || errObj.title || `HTTP ${response.status}`);
    const payUrl = typeof errObj.payment_url === "string" ? errObj.payment_url : null;
    const alt = errObj.alternative_action || null;
    let message = baseMsg;
    if (payUrl && !message.includes(payUrl)) {
      message = `${message} (${payUrl})`;
    } else if (alt && !message.includes(alt)) {
      message = `${message} ${alt}`;
    }
    const error = new Error(stripVTControlCharacters(String(message)));
    error.refused = response.status !== 409 && (payload?.success === false || (response.status >= 400 && response.status < 500));
    error.status = response.status;
    error.code = errObj.code ?? null;
    error.paymentUrl = payUrl;
    throw error;
  }
  if (response.headers.get("Idempotent-Replayed") === "true") payload.replayed = true;
  return payload;
}

function sleep(ms, signal) {
  return wait(ms, undefined, { signal });
}

/**
 * Expand a public YouTube channel, YouTube playlist, or TikTok account into a list of video URLs.
 * Free endpoint (0 credits, no API key required).
 */
export async function expandList(listUrl, options = {}) {
  const { older = false, baseUrl, fetchImpl = globalThis.fetch } = options;
  const payload = await postJson(
    "/v1/video/captions/list",
    { url: String(listUrl ?? "").trim(), ...(older ? { older: true } : {}) },
    { baseUrl, fetchImpl, authRequired: false },
  );
  const data = payload.data ?? {};
  return {
    url: data.url ?? listUrl,
    title: data.title ?? null,
    uploader: data.uploader ?? null,
    most: data.most ?? null,
    cut: Boolean(data.cut),
    videos: Array.isArray(data.videos) ? data.videos : [],
  };
}

/**
 * Download one video URL as MP4 (3 credits) or MP3/M4A audio (2 credits), polling automatically until ready.
 */
export async function downloadVideo(url, options = {}) {
  const {
    quality = "720",
    format = "mp4",
    startSeconds,
    endSeconds,
    webhookUrl,
    outputDir,
    outputPath,
    maxWaitMs = 15 * 60 * 1000,
    apiKey,
    baseUrl,
    fetchImpl = globalThis.fetch,
    sleepImpl = sleep,
  } = options;

  const targetUrl = String(url ?? "").trim();
  if (!targetUrl) {
    throw new Error("Pass a video URL.");
  }
  const requestBody = { url: targetUrl, quality, format };
  if (startSeconds !== undefined) requestBody.start_seconds = startSeconds;
  if (endSeconds !== undefined) requestBody.end_seconds = endSeconds;
  if (webhookUrl !== undefined) requestBody.webhook_url = webhookUrl;

  const { receipt, update, signal, agent } = options;
  const deadline = Date.now() + maxWaitMs;
  let jobId = receipt?.jobId;
  let requestKey = receipt?.key;
  let data;
  let delivered = 0;
  let used = receipt?.used ?? 0;
  let replayed = false;
  while (true) {
    signal?.throwIfAborted();
    const payload = await postJson("/v1/video/download", jobId ? { job_id: jobId } : requestBody,
      { apiKey, baseUrl, fetchImpl, requestKey, signal, agent });
    data = payload.data ?? {};
    jobId = data.job_id || jobId;
    if (webhookUrl || data.status !== "processing") {
      replayed = Boolean(payload.replayed);
      delivered = replayed ? 0 : (payload.credits_used ?? 0);
      used = Math.max(used, payload.credits_used ?? 0);
      // The service charges upon delivery of the link. Record that before opening it.
      update?.({ jobId, reserved: 0, used, delivered: true, key: randomUUID() }, delivered);
      break;
    }
    if (!jobId) throw new Error("Missing job ID for a processing download.");
    requestKey = randomUUID();
    update?.({ jobId, key: requestKey, started: Date.now() });
    if (Date.now() >= deadline) {
      throw new Error("Still processing. Resume with job " + jobId);
    }
    const waitSeconds = Number(data.retry_after_seconds ?? 5);
    await sleepImpl(Math.max(0, Math.min(waitSeconds * 1000, deadline - Date.now())), signal);
  }

  let savedPath = null;
  if (!webhookUrl && !data.download_url) throw new Error("No file link in the response.");
  if ((outputDir || outputPath) && data.download_url) {
    const safeName = basename(data.filename || `video-${Date.now()}.${format}`);
    const target = outputPath || join(outputDir, safeName);
    if (outputDir) await mkdir(outputDir, { recursive: true });
    const get = () => fetchImpl(data.download_url, { headers: { "User-Agent": agent || USER_AGENT }, signal });
    let fileResp = await get();
    // A replay of an answer can include a signed URL older than the URL's own lifetime.
    if (replayed && jobId && [401, 403].includes(fileResp.status)) {
      await fileResp.body?.cancel();
      const fresh = await postJson("/v1/video/download", { job_id: jobId }, { apiKey, baseUrl, fetchImpl, signal, agent });
      if (!fresh.data?.download_url) throw new Error("The job did not return a fresh link.");
      data = fresh.data;
      fileResp = await get();
    }
    if (!fileResp.ok || !fileResp.body) throw new Error("Failed to fetch video bytes: HTTP " + fileResp.status);
    const tmp = target + "." + randomUUID() + ".part";
    try {
      await pipeline(Readable.fromWeb(fileResp.body), createWriteStream(tmp, { flags: "wx", mode: 0o600 }), { signal });
      const { size } = await stat(tmp);
      const expected = fileResp.headers.get("content-length");
      if (!size || (expected && !fileResp.headers.has("content-encoding") && Number(expected) !== size)) {
        throw new Error("Incomplete media file. Resume to retrieve the same job.");
      }
      if (receipt) {
        update({ bytes: size });
        await link(tmp, target); // Atomic and cannot replace another file.
      } else {
        await rename(tmp, target);
      }
      savedPath = target;
    } finally {
      await unlink(tmp).catch(() => {});
    }
  }

  return {
    url: targetUrl,
    status: data.status ?? "done",
    downloadUrl: data.download_url ?? null,
    expiresAt: data.expires_at ?? null,
    filename: data.filename ?? null,
    filesizeMb: data.filesize_mb ?? null,
    durationSeconds: data.duration_seconds ?? null,
    quality: data.quality ?? quality,
    format: data.format ?? format,
    title: data.title ?? null,
    jobId: data.job_id ?? null,
    creditsUsed: delivered,
    savedPath,
  };
}

function csvEscape(value) {
  let s = value == null ? "" : String(value);
  if (/^[=+@\-\t\r]/.test(s)) s = "\x27" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Local preview. Counts the same URLs and existing files that the workers will use. */
export function planBatch(urls, options = {}) {
  return prepare(urls, { ...options, baseUrl: normalizeBase(options.baseUrl) }).info;
}

export async function downloadBatch(urls, options = {}) {
  const release = lockDirectory(options.outputDir);
  try {
    return await runBatch(urls, options);
  } finally {
    release();
  }
}

async function runBatch(urls, options) {
  const {
    concurrency = 4, quality = "720", format = "mp4", outputDir,
    writeReport = false, onResult, signal,
  } = options;
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new Error("Choose a positive whole number of workers.");
  const queue = prepare(urls, { ...options, baseUrl: normalizeBase(options.baseUrl) });
  const results = new Array(queue.list.length);
  const pending = [];
  let reason = null;
  let paymentUrl = null;
  let cursor = 0;
  let callbackError;

  async function record(idx, fields) {
    results[idx] = {
      url: queue.list[idx].url, ok: false, savedPath: null, downloadUrl: null, title: null,
      durationSeconds: null, creditsUsed: 0, error: null, ...fields,
    };
    try {
      await onResult?.(results[idx], idx, results.length);
    } catch (error) {
      callbackError = error;
      reason = "callback";
    }
  }

  for (const [idx, row] of queue.list.entries()) {
    if (row.saved) await record(idx, { ok: true, status: "saved", savedPath: row.path });
    else if (row.blocked) await record(idx, { status: "blocked", error: row.blocked });
    else pending.push(idx);
  }
  // Existing work has reserved its credits. Let workers waiting for room leave the
  // next new row for an in-flight call that might finish free (a replay or failure).
  const priority = idx => {
    const r = queue.list[idx].receipt;
    return r?.delivered ? 2 : r?.reserved ? 1 : 0;
  };
  pending.sort((a, b) => priority(b) - priority(a));
  async function worker() {
    while (cursor < pending.length && !reason && !signal?.aborted) {
      const idx = pending[cursor];
      const row = queue.list[idx];
      if (!queue.canStart(row)) return;
      const apiKey = resolveKey(options.apiKey);
      const receipt = queue.reserve(row);
      cursor++;
      let current = receipt;
      let debit = 0;
      const update = (fields, charge = 0) => {
        if (fields.delivered) debit = charge;
        queue.update(row, fields);
        current = { ...current, ...fields };
      };
      try {
        const res = await downloadVideo(row.source, {
          apiKey, quality, format, outputPath: row.path, receipt, update, signal,
          baseUrl: options.baseUrl, fetchImpl: options.fetchImpl, sleepImpl: options.sleepImpl,
          maxWaitMs: options.maxWaitMs, agent: options.agent,
        });
        await record(idx, { ...res, url: row.url, ok: true });
      } catch (error) {
        if (error.refused && !current.delivered) update({ reserved: 0 });
        if (error.status === 402) {
          reason = "credits";
          paymentUrl ||= error.paymentUrl || KEY_URL;
        } else if ([401, 403, 429].includes(error.status)) {
          reason ||= error.status === 429 ? "rate_limit" : "access";
        }
        await record(idx, {
          status: current.delivered ? "unsaved" : reason || signal?.aborted ? "paused" : "failed",
          creditsUsed: debit, jobId: current.jobId ?? null,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  // Do not release the directory lock while a sibling is still writing files.
  const workers = Array.from({ length: Math.min(concurrency, pending.length) }, () =>
    worker().catch(error => { reason = "error"; throw error; }));
  const ended = await Promise.allSettled(workers);
  const rejected = ended.find(r => r.status === "rejected");
  if (rejected) throw rejected.reason;
  if (callbackError) throw callbackError;
  if (cursor < pending.length || signal?.aborted) reason ||= signal?.aborted ? "cancelled" : "budget";
  for (const idx of pending.slice(cursor)) await record(idx, { status: "paused", error: reason });
  if (callbackError) throw callbackError;

  let reportPath = null;
  if (writeReport && outputDir) {
    reportPath = join(outputDir, "report.csv");
    const header = "url,status,saved_path,title,duration_seconds,credits_used,error";
    const lines = results.map(r =>
      [r.url, r.status, r.savedPath, r.title, r.durationSeconds, r.creditsUsed, r.error].map(csvEscape).join(","));
    const tmp = reportPath + "." + randomUUID();
    await writeFile(tmp, [header, ...lines, ""].join("\n"), { flag: "wx", mode: 0o600 });
    try {
      await link(tmp, reportPath);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      reportPath = join(outputDir, "report-" + randomUUID() + ".csv");
      await link(tmp, reportPath);
    } finally {
      await unlink(tmp).catch(() => {});
    }
  }
  const succeeded = results.filter(r => r.ok).length;
  const paused = results.filter(r => r.status === "paused").length;
  const failed = results.length - succeeded - paused;
  const creditsUsed = results.reduce((sum, r) => sum + r.creditsUsed, 0);
  return {
    results, total: results.length, succeeded, failed, paused, reason, paymentUrl,
    creditsUsed, reportPath, availableCredits: queue.remaining(),
  };
}
