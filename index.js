/**
 * Bulk video downloader for Node.js (YouTube, TikTok, Instagram Reels, Facebook, X/Twitter, Vimeo, and 1,000+ sites).
 * Zero runtime dependencies: runs on Node 18+ fetch with concurrent worker pools, channel/playlist expansion,
 * automatic polling, CSV report export, and no cookies, ffmpeg, or proxies required on your server.
 */

import { createWriteStream, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const VERSION = "0.1.2";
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
 * A key for the person at this terminal with nothing to copy: they open the link `say` shows, on any device, and allow it
 * (OAuth's device grant, RFC 8628). The key is kept on this machine and returned; throws when nobody allowed it.
 */
export async function signIn({
  say = console.log,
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
  const asked = await ask(`${normalizeBase(baseUrl)}/v1/oauth/device`, { client_id: "bulk-video-downloader-js" });
  if (!asked?.verification_uri_complete) {
    throw new Error(`Suprsonic could not start a sign-in. Make a key here instead: ${KEY_URL}`);
  }
  say(
    `Open this link on any device and allow it, and this goes on by itself:\n\n  ${asked.verification_uri_complete}\n\n` +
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

async function postJson(endpoint, body, { apiKey, baseUrl, fetchImpl = globalThis.fetch, authRequired = true } = {}) {
  const headers = {
    "Content-Type": "application/json",
    "User-Agent": USER_AGENT,
  };
  if (authRequired) {
    headers.Authorization = `Bearer ${resolveKey(apiKey)}`;
  }
  const url = `${normalizeBase(baseUrl)}${endpoint}`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload?.success) {
    const err = payload?.error ?? payload?.detail ?? payload ?? {};
    const errObj = typeof err === "object" && err !== null ? err : { message: String(err) };
    const baseMsg = errObj.message || errObj.detail || errObj.title || `HTTP ${response.status}`;
    const payUrl = errObj.payment_url || null;
    const alt = errObj.alternative_action || null;
    let message = baseMsg;
    if (payUrl && !message.includes(payUrl)) {
      message = `${message} (${payUrl})`;
    } else if (alt && !message.includes(alt)) {
      message = `${message} ${alt}`;
    }
    const error = new Error(message);
    error.status = response.status;
    error.code = errObj.code ?? null;
    error.paymentUrl = payUrl;
    throw error;
  }
  return payload;
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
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

  let payload = await postJson("/v1/video/download", requestBody, { apiKey, baseUrl, fetchImpl });
  let data = payload.data ?? {};
  const deadline = Date.now() + maxWaitMs;

  while (!webhookUrl && data.status === "processing" && data.job_id) {
    if (Date.now() >= deadline) {
      throw new Error(`Video download timed out while processing (job_id: ${data.job_id})`);
    }
    const waitSeconds = Number(data.retry_after_seconds ?? 5);
    await sleepImpl(Math.max(0, Math.min(waitSeconds * 1000, deadline - Date.now())));
    payload = await postJson("/v1/video/download", { job_id: data.job_id }, { apiKey, baseUrl, fetchImpl });
    data = payload.data ?? {};
  }

  let savedPath = null;
  if ((outputDir || outputPath) && data.download_url) {
    const safeName = basename(data.filename || `video-${Date.now()}.${format}`);
    const target = outputPath || join(outputDir, safeName);
    if (outputDir) await mkdir(outputDir, { recursive: true });
    const fileResp = await fetchImpl(data.download_url, { headers: { "User-Agent": USER_AGENT } });
    if (!fileResp.ok || !fileResp.body) {
      throw new Error(`Failed to fetch video bytes: HTTP ${fileResp.status}`);
    }
    await pipeline(Readable.fromWeb(fileResp.body), createWriteStream(target));
    savedPath = target;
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
    creditsUsed: payload.credits_used ?? 0,
    savedPath,
  };
}

function csvEscape(value) {
  const s = value == null ? "" : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Download an array of video URLs concurrently with bounded workers, optional progress callback, and optional CSV report.
 * Failed URLs do not abort the batch and cost 0 credits.
 */
export async function downloadBatch(urls, options = {}) {
  const {
    concurrency = 4,
    quality = "720",
    format = "mp4",
    outputDir,
    writeReport = false,
    onResult,
    apiKey,
    baseUrl,
    fetchImpl = globalThis.fetch,
    sleepImpl = sleep,
  } = options;

  const unique = [...new Set(urls.map((u) => String(u ?? "").trim()).filter(Boolean))];
  const results = new Array(unique.length);
  let cursor = 0;

  async function worker() {
    while (cursor < unique.length) {
      const idx = cursor++;
      const url = unique[idx];
      try {
        const res = await downloadVideo(url, {
          quality,
          format,
          outputDir,
          apiKey,
          baseUrl,
          fetchImpl,
          sleepImpl,
        });
        results[idx] = { ok: true, ...res, error: null };
      } catch (err) {
        results[idx] = {
          ok: false,
          url,
          status: "failed",
          downloadUrl: null,
          savedPath: null,
          title: null,
          durationSeconds: null,
          creditsUsed: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
      if (onResult) {
        await onResult(results[idx], idx, unique.length);
      }
    }
  }

  const workers = Math.max(1, Math.min(Number(concurrency) || 1, unique.length || 1));
  await Promise.all(Array.from({ length: workers }, () => worker()));

  let reportPath = null;
  if (writeReport && outputDir) {
    await mkdir(outputDir, { recursive: true });
    reportPath = join(outputDir, "report.csv");
    const header = "url,status,saved_path,title,duration_seconds,credits_used,error";
    const lines = results.map((r) =>
      [r.url, r.status, r.savedPath, r.title, r.durationSeconds, r.creditsUsed, r.error]
        .map(csvEscape)
        .join(","),
    );
    await writeFile(reportPath, `${header}\n${lines.join("\n")}\n`, "utf8");
  }

  const succeeded = results.filter((r) => r.ok).length;
  const failed = results.length - succeeded;
  const creditsUsed = results.reduce((sum, r) => sum + (Number(r.creditsUsed) || 0), 0);
  return { results, total: results.length, succeeded, failed, creditsUsed, reportPath };
}
