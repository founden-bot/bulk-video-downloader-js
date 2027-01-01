#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs, stripVTControlCharacters } from "node:util";
import {
  downloadBatch, expandList, extractUrls, freeCreditsStep, openInBrowser, planBatch, savedKey, signIn, waitForFreeCredits,
} from "../index.js";

const args = process.argv.slice(2);
const help = `Usage: bulk-video-downloader <file-or-url...> [--out videos] [--format mp4|mp3|m4a] [--quality 720|1080] [--workers 4] [--limit N] [--expand] [--max-credits N] [--dry-run] [--report]
       bulk-video-downloader login

Pass - for standard input. The limit on credits includes previous runs in this folder.
Repeat the command to resume. Keep the hidden .suprsonic-downloads receipts with your files.`;

function integer(value, flag, min = 1) {
  const number = Number(value);
  if (!value.trim() || !Number.isSafeInteger(number) || number < min) throw new Error("Invalid --" + flag);
  return number;
}

/** Signed in, and the free credits of an account made on the way there. Says so when those are still to come. */
async function connect(say) {
  const apiKey = await signIn({ say, open: openInBrowser });
  if (await waitForFreeCredits({ say, apiKey })) return true;
  say("Run the same command again once they are there.");
  return false;
}

async function main() {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      help: { type: "boolean", short: "h" }, report: { type: "boolean" }, expand: { type: "boolean" },
      "dry-run": { type: "boolean" }, "max-credits": { type: "string" },
      out: { type: "string", short: "o", default: "videos" },
      quality: { type: "string", short: "q", default: "720" },
      format: { type: "string", short: "f", default: "mp4" },
      limit: { type: "string", short: "n" }, workers: { type: "string", short: "w", default: "4" },
    },
  });
  if (values.help || !args.length) {
    console.log(help);
    if (!values.help) process.exitCode = 1;
    return;
  }
  if (positionals[0] === "login") {
    if (values["dry-run"]) throw new Error("Login cannot be previewed.");
    await connect(console.log);
    return;
  }
  if (!values.out.trim()) throw new Error("Provide an output folder.");
  const limit = values.limit === undefined ? undefined : integer(values.limit, "limit");
  const opts = {
    outputDir: values.out, format: values.format, quality: values.quality,
    maxCredits: values["max-credits"] === undefined ? undefined : integer(values["max-credits"], "max-credits", 0),
    concurrency: integer(values.workers, "workers"),
  };
  const links = [];
  for (const item of positionals) {
    if (item === "-") {
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      links.push(...extractUrls(Buffer.concat(chunks).toString("utf8")));
    } else if (/^https?:\/\//i.test(item)) {
      if (values.expand) {
        const list = await expandList(item, { older: limit > 200 });
        links.push(...list.videos.map(v => v.url));
      } else links.push(item);
    } else links.push(...extractUrls(await readFile(item, "utf8")));
  }
  const plan = planBatch(planBatch(links, opts).urls.slice(0, limit), opts);
  if (!plan.total) throw new Error("No video URLs found.");
  const room = plan.availableCredits === null ? "" : `, ${plan.availableCredits} credits left under the folder limit`;
  console.log(`${plan.total} unique, ${plan.saved} already saved, ${plan.blocked} blocked. ${plan.reservedCredits} credits reserved, up to ${plan.maxNewCredits} new credits for the list${room}.`);
  if (values["dry-run"]) {
    for (const url of plan.urls) console.log(stripVTControlCharacters(url));
    return;
  }
  const hasKey = Boolean((process.env.SUPRSONIC_API_KEY ?? "").trim() || savedKey());
  if (!hasKey && process.stdin.isTTY && process.stderr.isTTY && plan.total > plan.saved + plan.blocked && opts.maxCredits !== 0) {
    if (!(await connect(console.error))) {
      process.exitCode = 1;
      return;
    }
  }
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const summary = await downloadBatch(plan.urls, {
      ...opts, writeReport: values.report, signal: abort.signal,
      onResult: (item, idx, total) => {
        if (item.status === "paused") return;
        const line = item.ok ? item.savedPath : item.url + " " + item.error;
        console.error(stripVTControlCharacters(`[${idx + 1}/${total}] ${item.status} ${line} (${item.creditsUsed} credits)`));
      },
    });
    console.log(`${summary.succeeded}/${summary.total} saved in ${opts.outputDir}, ${summary.creditsUsed} credits used this run. ${summary.failed} failed, ${summary.paused} paused.`);
    if (summary.reportPath) console.log("Report", summary.reportPath);
    // An account whose free credits wait on its confirmation email is told that, never to buy some first.
    const step = summary.reason === "credits" ? await freeCreditsStep() : "";
    if (step) console.error(step);
    else if (summary.paymentUrl) console.error("Add credits to the same account", stripVTControlCharacters(summary.paymentUrl));
    if (summary.reason === "budget") console.error("Folder limit reached. Increase --max-credits to allow more.");
    if (summary.reason && !["budget", "credits"].includes(summary.reason)) console.error("Stopped", summary.reason);
    if (summary.paused || summary.failed) {
      console.error("Repeat the command with the same output folder to resume.");
      process.exitCode = 1;
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

main().catch(error => {
  console.error(stripVTControlCharacters(String(error.message ?? error)));
  process.exitCode = 1;
});
