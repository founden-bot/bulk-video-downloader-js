# Bulk Video Downloader for Node.js

`bulk-video-downloader` downloads lists of videos concurrently from **YouTube, YouTube Shorts, TikTok, Instagram Reels, Facebook, X (Twitter), Vimeo, and 1,000+ other sites** as MP4 (360p to 1080p) or audio-only MP3/M4A.

Zero runtime dependencies (Node 18+ `fetch`), no local `yt-dlp`, no FFmpeg install, no cookies, and no residential proxies to rotate. Works reliably from cloud servers (AWS, Vercel, Docker, GitHub Actions) where YouTube blocks datacenter IPs.

Prefer no-code in the browser? Queue 1 to 1,000 videos on our servers at [suprsonic.ai/youtube-channel-downloader](https://suprsonic.ai/youtube-channel-downloader?utm_source=bulk-video-downloader-js&utm_medium=npm), [suprsonic.ai/instagram-reels-downloader](https://suprsonic.ai/instagram-reels-downloader?utm_source=bulk-video-downloader-js&utm_medium=npm), or [suprsonic.ai/tiktok-profile-downloader](https://suprsonic.ai/tiktok-profile-downloader?utm_source=bulk-video-downloader-js&utm_medium=npm).

```bash
npm install bulk-video-downloader
npx bulk-video-downloader login   # one link to open, 25 free credits, no card

# Download every URL in a text, CSV, or JSON file (4 parallel workers)
npx bulk-video-downloader links.csv --out ./videos --quality 720 --workers 4 --report
```

## Features

- **Any URL list**: Pass a `.txt`, `.csv`, `.json` file, multiple URLs, or pipe from stdin (`cat links.txt | npx bulk-video-downloader -`).
- **Channel & playlist expansion**: Expand YouTube channels, playlists, and TikTok accounts into video lists (`--expand` or `expandList()`).
- **Concurrent worker pool**: Configurable parallelism (`--workers 4`), automatic polling of long videos, and CSV report export (`--report`).
- **Failed links cost 0 credits**: Private, deleted, or unavailable videos never abort the batch and are never billed.

## API Key (25 Free Credits)

`npx bulk-video-downloader login` shows one link. Open it on any device and allow it, and the key is kept on this machine: nothing to copy. In a terminal without a key, a download asks for the same by itself. On a server or in CI, set `SUPRSONIC_API_KEY` to a key you make by hand, with **25 free credits** (no card, enough for 8 videos): [suprsonic.ai/get-api-key](https://suprsonic.ai/get-api-key?utm_source=bulk-video-downloader-js&utm_medium=npm).

## Node.js / TypeScript Usage

```js
import { downloadBatch, expandList, extractUrls } from "bulk-video-downloader";

// 1. Download a list of URLs across platforms concurrently
const batch = await downloadBatch(
  [
    "https://www.youtube.com/watch?v=jNQXAC9IVRw",
    "https://www.instagram.com/reel/Dgp13DsOpLr/",
    "https://x.com/SpaceX/status/1845442658397049011",
    "https://www.facebook.com/watch/?v=1012816858107946",
  ],
  {
    quality: "720",
    format: "mp4",
    concurrency: 4,
    outputDir: "./videos",
    writeReport: true,
  },
);
console.log(batch.succeeded, batch.creditsUsed, batch.reportPath);

// 2. Expand a YouTube playlist or channel (0 credits)
const list = await expandList("https://www.youtube.com/playlist?list=PLUl4u3cNGP63EdVPNLG3ToM6LaEUuStEY");
console.log(list.title, list.videos.length);
```

## CLI Examples

```bash
# Download every link in a CSV as 720p MP4 with a report.csv summary
npx bulk-video-downloader links.csv --out ./videos --quality 720 --report

# Extract MP3 audio from the first 25 videos of a YouTube channel
npx bulk-video-downloader "https://www.youtube.com/@NASA/videos" --expand --limit 25 --format mp3 --out ./audio

# Preview URL count and maximum credit cost without downloading
npx bulk-video-downloader links.txt --dry-run
```

## Pricing

| Action | Credits | Notes |
|---|---|---|
| Download video as MP4 | 3 credits | Any length up to 12 hours (360p, 480p, 720p, 1080p) |
| Download audio only as MP3 or M4A | 2 credits | Direct extraction |
| Expand channel / playlist (`expandList`) | **0 credits** | Free metadata list |
| Private, deleted, or failed video | **0 credits** | Failed calls are never billed |

25 credits are free on signup. Non-expiring one-time packs start at **$9 for 500 credits** (~166 videos) and **$25 for 2,000 credits** (~666 videos) with no monthly subscription ([see plans and packs](https://suprsonic.ai/plans?utm_source=bulk-video-downloader-js&utm_medium=npm)).

Made by [Suprsonic](https://suprsonic.ai/apis/video-download?utm_source=bulk-video-downloader-js&utm_medium=npm), MIT licensed. Python companion package: `pip install bulk-video-downloader`.

## Try Live (Zero Login), Hosted Video MCP & Pricing

- **Zero-login browser playground:** [suprsonic.ai/playground](https://suprsonic.ai/playground?utm_source=bulk-video-downloader&utm_medium=npm)
- **Hosted Video MCP Server (Claude Code, Cursor, Codex, OpenAI Agents):** `https://suprsonic.ai/v1/mcp/video` (full 29-tool server: `https://suprsonic.ai/v1/mcp`)
- **9-Framework AI Agent Starter Cookbook:** [github.com/founden-bot/suprsonic-mcp-cookbook](https://github.com/founden-bot/suprsonic-mcp-cookbook)
- **Pricing ($0 on failed downloads):** 25 free credits on email confirmation (no card) at [suprsonic.ai/get-api-key](https://suprsonic.ai/get-api-key?utm_source=bulk-video-downloader&utm_medium=npm), non-expiring packs from [$9 Starter Pack (500 credits)](https://suprsonic.ai/get-api-key?buy_pack=starter_500&utm_source=bulk-video-downloader&utm_medium=npm), Pro $29/mo (7-day / 300-credit free trial) at [suprsonic.ai/plans](https://suprsonic.ai/plans), or [$290 Pro Annual Pass (24,000 credits)](https://suprsonic.ai/get-api-key?buy_pack=annual_pro_290&utm_source=bulk-video-downloader&utm_medium=npm).
