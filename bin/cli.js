#!/usr/bin/env node
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { downloadBatch, expandList, extractUrls, savedKey, signIn } from "../index.js";

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(
    "Usage: bulk-video-downloader <file-or-url...> [--out videos] [--format mp4|mp3|m4a] [--quality 720|1080] [--workers 4] [--limit 50] [--expand] [--dry-run] [--report]\n" +
      "       bulk-video-downloader login    connect this machine to a Suprsonic account (25 free credits, no card)",
  );
  process.exit(args.length === 0 ? 1 : 0);
}

if (args[0] === "login") {
  try {
    await signIn();
    process.exit(0);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

const VALUE_FLAGS = new Set(["--out", "-o", "--format", "-f", "--quality", "-q", "--workers", "-w", "--limit", "-n"]);
function flagValue(names, fallback) {
  for (const name of names) {
    const idx = args.indexOf(name);
    if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  }
  return fallback;
}

const inputs = [];
for (let i = 0; i < args.length; i++) {
  if (VALUE_FLAGS.has(args[i])) {
    i++;
    continue;
  }
  if (args[i].startsWith("--") || (args[i].startsWith("-") && args[i] !== "-")) {
    continue;
  }
  inputs.push(args[i]);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

try {
  let urls = [];
  for (const item of inputs) {
    if (item === "-") {
      urls.push(...extractUrls(await readStdin()));
    } else if (/^https?:\/\//i.test(item)) {
      if (args.includes("--expand")) {
        const list = await expandList(item, { older: Number(flagValue(["--limit", "-n"], "200")) > 200 });
        urls.push(...list.videos.map((v) => v.url));
      } else {
        urls.push(item);
      }
    } else if (existsSync(item)) {
      urls.push(...extractUrls(await readFile(item, "utf8")));
    } else {
      throw new Error(`Input not found or not a URL: ${item}`);
    }
  }

  urls = [...new Set(urls)];
  const limit = Number(flagValue(["--limit", "-n"], "0"));
  if (limit > 0) urls = urls.slice(0, limit);

  if (urls.length === 0) {
    console.error("No video URLs found.");
    process.exit(1);
  }

  const format = flagValue(["--format", "-f"], "mp4");
  const quality = flagValue(["--quality", "-q"], "720");
  const outputDir = flagValue(["--out", "-o"], "videos");
  const concurrency = Number(flagValue(["--workers", "-w"], "4"));
  const perVideo = format === "mp4" ? 3 : 2;

  if (args.includes("--dry-run")) {
    console.log(`${urls.length} URL(s), format=${format}, quality=${quality}, estimated max credits=${urls.length * perVideo}`);
    for (const u of urls) console.log(u);
    process.exit(0);
  }

  // Somebody at a terminal is asked to sign in here, once. A script or a server has nobody to ask, and is told how instead.
  const hasKey = Boolean((process.env.SUPRSONIC_API_KEY ?? "").trim() || savedKey());
  if (!hasKey && process.stdin.isTTY && process.stderr.isTTY) {
    console.error(`${urls.length === 1 ? "This video" : `These ${urls.length} videos`} cost at most ${urls.length * perVideo} credits. It needs you to sign in once.`);
    await signIn({ say: console.error });
  }

  const summary = await downloadBatch(urls, {
    concurrency,
    quality,
    format,
    outputDir,
    writeReport: args.includes("--report"),
    onResult: (item, idx, total) => {
      if (item.ok) {
        console.log(`[${idx + 1}/${total}] ${item.savedPath ?? item.downloadUrl} (${item.creditsUsed} credits)`);
      } else {
        console.error(`[${idx + 1}/${total}] FAILED ${item.url}: ${item.error}`);
      }
    },
  });
  console.log(
    `Done: ${summary.succeeded}/${summary.total} saved in ${outputDir} (${summary.creditsUsed} credits used, ${summary.failed} failed)${summary.reportPath ? `. Report: ${summary.reportPath}` : ""}`,
  );
  process.exit(summary.failed > 0 && summary.succeeded === 0 ? 1 : 0);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
