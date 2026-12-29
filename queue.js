/**
 * One trusted output folder owns its budget and its receipts across CLI, SDK and MCP runs.
 * Reserve synchronously before each POST. A crash or lost response leaves that reservation
 * in place until the same Idempotency-Key or job confirms the outcome.
 */
import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, readdirSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostname } from "node:os";

const REPLAY_MS = 24 * 60 * 60 * 1000; // /v1 Idempotency-Key lifetime
const JOURNAL = ".suprsonic-downloads";
const digest = value => createHash("sha256").update(value).digest("hex");

function videoIdentity(url) {
  const u = new URL(url);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) {
    throw new Error("Use public HTTP(S) video links without embedded credentials.");
  }
  // Match video_jobs._same_video. Preserve extra parameters and case, including signed URLs.
  const id = u.searchParams.get("v") || u.pathname.split("/").pop();
  if (/^[A-Za-z0-9_-]{11}$/.test(id)) {
    const canonical = "https://youtu.be/" + id;
    for (const host of ["www.youtube.com", "youtube.com", "m.youtube.com"]) {
      if (url === "https://" + host + "/watch?v=" + id || url === "https://" + host + "/shorts/" + id) return canonical;
    }
  }
  return url;
}

function readJournal(dir) {
  const items = Object.create(null);
  if (!dir || !existsSync(join(dir, JOURNAL))) return items;
  const folder = join(dir, JOURNAL);
  if (!lstatSync(folder).isDirectory()) throw new Error("Expected a private download journal directory.");
  for (const name of readdirSync(folder)) {
    if (!name.endsWith(".json")) continue;
    const file = join(folder, name);
    if (!lstatSync(file).isFile()) throw new Error("Expected a regular download receipt.");
    const r = JSON.parse(readFileSync(file, "utf8"));
    if (!r || !Number.isSafeInteger(r.reserved) || r.reserved < 0 || !Number.isSafeInteger(r.used) || r.used < 0
        || typeof r.key !== "string" || !Number.isFinite(r.started)) {
      throw new Error("Cannot verify the credit history in " + file);
    }
    items[name.slice(0, -5)] = r;
  }
  return items;
}

export function lockDirectory(dir) {
  if (!dir) return () => {};
  mkdirSync(dir, { recursive: true });
  const file = join(dir, JOURNAL + ".lock");
  try {
    writeFileSync(file, hostname() + " pid " + process.pid + "\n", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error("Output folder in use. If the previous process crashed, check its host and PID before removing " + file);
  }
  const release = () => {
    process.off("exit", release);
    unlinkSync(file);
  };
  try {
    mkdirSync(join(dir, JOURNAL), { mode: 0o700, recursive: true });
  } catch (error) {
    release();
    throw error;
  }
  process.once("exit", release);
  return release;
}

export function prepare(urls, { outputDir, maxCredits, format = "mp4", quality = "720", baseUrl }) {
  if (maxCredits !== undefined && (!Number.isSafeInteger(maxCredits) || maxCredits < 0)) {
    throw new Error("maxCredits must be a non-negative whole number.");
  }
  if (!["mp4", "mp3", "m4a"].includes(format) || !["360", "480", "720", "1080", "best"].includes(quality)) {
    throw new Error("Choose mp4, mp3 or m4a and a quality of 360, 480, 720, 1080 or best.");
  }
  const price = format === "mp4" ? 3 : 2;
  const dir = outputDir;
  const items = readJournal(dir);
  const rows = new Map();
  let committed = Object.values(items).reduce((sum, item) => sum + item.used + item.reserved, 0);

  function write(id, row) {
    const old = items[id];
    committed += row.used + row.reserved - (old ? old.used + old.reserved : 0);
    items[id] = row;
    if (dir) {
      const file = join(dir, JOURNAL, id + ".json");
      const tmp = file + "." + randomUUID();
      const fd = openSync(tmp, "wx", 0o600);
      try {
        writeFileSync(fd, JSON.stringify(row));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, file);
    }
  }

  for (const input of urls) {
    const url = String(input ?? "").trim();
    if (!url) continue;
    const source = videoIdentity(url);
    const id = digest(JSON.stringify([baseUrl, source, quality, format]));
    if (rows.has(id)) continue;
    const path = dir ? join(dir, "video-" + id.slice(0, 24) + "." + format) : null;
    const receipt = items[id];
    const present = path && lstatSync(path, { throwIfNoEntry: false });
    const saved = Boolean(present && present.isFile() && receipt?.bytes > 0 && present.size === receipt.bytes);
    const blocked = present && !saved ? "File already exists or was changed. Check " + path :
      receipt?.delivered && !receipt.jobId ? "No job ID to restore this file. Check the original receipt." :
      receipt?.reserved && !receipt.jobId && Date.now() >= receipt.started + REPLAY_MS
        ? "The first request is unconfirmed and its replay period ended. Check your account before starting a fresh download." : null;
    rows.set(id, { id, url, path, saved, blocked, receipt, source });
  }
  const list = [...rows.values()];
  const remaining = () => maxCredits === undefined ? null : Math.max(0, maxCredits - committed);
  const newRows = list.filter(r => !r.saved && !r.blocked && !r.receipt?.reserved && !r.receipt?.delivered);
  const info = {
    total: list.length,
    saved: list.filter(r => r.saved).length,
    blocked: list.filter(r => r.blocked).length,
    creditsPerFile: price,
    reservedCredits: list.reduce((sum, r) => sum + (r.receipt?.reserved ?? 0), 0),
    maxNewCredits: newRows.length * price,
    committedCredits: committed,
    availableCredits: remaining(),
    urls: list.map(r => r.url),
  };
  return {
    list, info, remaining,
    canStart(row) {
      if (row.receipt?.delivered || maxCredits === undefined) return true;
      return committed + (row.receipt?.reserved ? 0 : price) <= maxCredits;
    },
    reserve(row) {
      const old = row.receipt;
      if (old?.delivered || old?.reserved) return old;

      const next = { key: randomUUID(), started: Date.now(), reserved: price, used: 0, jobId: old?.jobId };
      write(row.id, next);
      return next;
    },
    update(row, fields) {
      write(row.id, { ...items[row.id], ...fields });
    },
  };
}
