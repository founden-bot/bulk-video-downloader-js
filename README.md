# Bulk Video Downloader for Node.js

`bulk-video-downloader` downloads lists of videos concurrently from **YouTube, YouTube Shorts, TikTok, Instagram Reels, Facebook, X (Twitter), Vimeo, and 1,000+ other sites** as MP4 (360p to 1080p) or audio-only MP3/M4A.

Zero runtime dependencies (Node 18+ `fetch`), no local `yt-dlp`, no FFmpeg install, no cookies, and no residential proxies to rotate. Works reliably from cloud servers (AWS, Vercel, Docker, GitHub Actions) where YouTube blocks datacenter IPs.

Prefer no-code in the browser? Queue 1 to 1,000 videos on our servers at [suprsonic.ai/youtube-channel-downloader](https://suprsonic.ai/youtube-channel-downloader?utm_source=bulk-video-downloader-js&utm_medium=npm), [suprsonic.ai/instagram-reels-downloader](https://suprsonic.ai/instagram-reels-downloader?utm_source=bulk-video-downloader-js&utm_medium=npm), or [suprsonic.ai/tiktok-profile-downloader](https://suprsonic.ai/tiktok-profile-downloader?utm_source=bulk-video-downloader-js&utm_medium=npm).

```bash
npm install bulk-video-downloader
export SUPRSONIC_API_KEY=omk_...

# Download every URL in a text, CSV, or JSON file (4 parallel workers)
npx bulk-video-downloader links.csv --out ./videos --quality 720 --workers 4 --report
```

## Features

- **Any URL list**: Pass a `.txt`, `.csv`, `.json` file, multiple URLs, or pipe from stdin (`cat links.txt | npx bulk-video-downloader -`).
- **Channel & playlist expansion**: Expand YouTube channels, playlists, and TikTok accounts into video lists (`--expand` or `expandList()`).
- **Concurrent worker pool**: Configurable parallelism (`--workers 4`), automatic polling of long videos, and CSV report export (`--report`).
- **Failed links cost 0 credits**: Private, deleted, or unavailable videos never abort the batch and are never billed.

## API Key (25 Free Credits)

Get a free API key with **25 free credits** on email confirmation (no card, enough for 8 videos): [suprsonic.ai/get-api-key](https://suprsonic.ai/get-api-key?utm_source=bulk-video-downloader-js&utm_medium=npm).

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

## Live Browser Tools, Agent Skills & Hugging Face Spaces

Try Suprsonic capabilities directly in your browser (25 free credits on signup, no card; failed calls cost $0; keyless x402 & Stripe MPP available from `$0.01-$0.18/call`):

- **Video & Audio:** [TikTok Downloader](https://suprsonic.ai/tiktok-video-downloader), [Facebook Downloader](https://suprsonic.ai/facebook-video-downloader), [Video Clipper](https://suprsonic.ai/video-clipper), [SRT/VTT Subtitle Generator](https://suprsonic.ai/subtitle-generator), [Video to Frames](https://suprsonic.ai/video-to-frames), [Audio Transcriber](https://suprsonic.ai/audio-transcriber), [Ad Breakdown](https://suprsonic.ai/ad-breakdown)
- **Web Data & Enrichment:** [Email Verifier](https://suprsonic.ai/email-verifier), [Work Email Finder](https://suprsonic.ai/email-finder), [Phone Validator](https://suprsonic.ai/phone-validator), [Google Maps Scraper](https://suprsonic.ai/google-maps-scraper), [Company Enrichment](https://suprsonic.ai/company-enrichment), [Website Screenshot](https://suprsonic.ai/website-screenshot)
- **Document AI & Media:** [Invoice OCR Parser](https://suprsonic.ai/invoice-parser), [Background Remover](https://suprsonic.ai/background-remover), [File Converter](https://suprsonic.ai/file-converter), [JSON Extractor](https://suprsonic.ai/json-extractor)
- **Ecosystem:** [14 Agent Skills](https://github.com/founden-bot/suprsonic-skills) | [20 Live Hugging Face Spaces](https://huggingface.co/suprsonic) | [n8n Verified Node & 9 Blueprints](https://github.com/founden-bot/n8n-suprsonic-workflows)

## Run in Docker (`linux/amd64` & `linux/arm64`)

Download full playlists, channels, or URL lists in parallel on any server or CI runner with zero Node/yt-dlp setup:

```bash
docker run --rm \
  -v "$PWD/videos:/videos" \
  -e SUPRSONIC_API_KEY="omk_your_key" \
  suprsonicai/bulk-video-downloader --expand "https://www.youtube.com/@channel" --limit 25 --out /videos --report
```

- **Docker Hub:** `suprsonicai/bulk-video-downloader:latest`
- **GHCR:** `ghcr.io/founden-bot/bulk-video-downloader-js:latest`
- **Web channel downloader:** [suprsonic.ai/youtube-channel-downloader](https://suprsonic.ai/youtube-channel-downloader?utm_source=dockerhub&utm_medium=bulk_video_downloader)
- **Free API key (25 credits, no card):** [suprsonic.ai/get-api-key](https://suprsonic.ai/get-api-key?utm_source=dockerhub&utm_medium=bulk_video_downloader)
- **Pro Annual Pass ($290 for 24,000 non-expiring credits):** [suprsonic.ai/get-api-key?buy_pack=annual_pro_290](https://suprsonic.ai/get-api-key?buy_pack=annual_pro_290&utm_source=dockerhub&utm_medium=bulk_video_downloader)

## 1-Click Login, Official MCP OCI Containers & Self-Serve Pricing

- **1-click terminal login (saves `~/.config/suprsonic/key`, 25 free credits, no card):** `uvx suprsonic login`
- **Multi-arch Docker & Official MCP Registry OCI:** `docker run --rm suprsonicai/bulk-video-downloader` (plus `docker run --rm -i suprsonicai/video-mcp-server` with 1-click in-chat device login)
- **Scale on Stripe (failed calls cost $0):** [Start 7-day Pro trial ($0 today, then $29/mo)](https://suprsonic.ai/app/subscription?plan=pro&sent_by=bulk_video_downloader&screen_hint=signup) | [$9 Starter Pack (500 cr)](https://suprsonic.ai/get-api-key?buy_pack=starter_500&utm_source=github&utm_medium=bulk_video_downloader) | [$29 Developer Pack (2,500 cr)](https://suprsonic.ai/get-api-key?buy_pack=dev_29&utm_source=github&utm_medium=bulk_video_downloader) | [$290 Pro Annual Pass (24,000 cr)](https://suprsonic.ai/get-api-key?buy_pack=annual_pro_290&utm_source=github&utm_medium=bulk_video_downloader)
