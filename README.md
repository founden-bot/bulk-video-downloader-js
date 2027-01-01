# Bulk Video Downloader for Node.js

Save a list of public videos or audio files to one folder. See the cost first, set a credit limit and resume with the same command after a network interruption or a top-up. Use links you have permission to download.

Works with YouTube, Shorts, TikTok, Instagram Reels, Facebook, X and Vimeo. Node 18.7 or later, no runtime dependencies. Suprsonic fetches the media, so your machine needs no FFmpeg or browser cookies.

## Try your own list

Put the URLs in a text file, CSV or JSON file. The preview needs no key and sends no individual links.

```bash
npx bulk-video-downloader links.csv --out ./videos --dry-run
npx bulk-video-downloader login
npx bulk-video-downloader links.csv --out ./videos --max-credits 24 --report
```

The login command opens the sign-in page in your browser, shows its link for another device and saves your key locally. If you sign up with an email address, click the link in the confirmation email: the command waits for your free credits and goes on by itself. For scripts, set `SUPRSONIC_API_KEY` in your environment. [Get a key](https://suprsonic.ai/get-api-key?utm_source=bulk-video-downloader-js&utm_medium=npm) with 25 credits on email confirmation, no card needed.

A successful MP4 costs 3 credits. MP3 or M4A costs 2. A 24-credit limit covers eight videos or twelve audio files. A refused or unavailable video uses zero. Suprsonic charges when it delivers a file link. If the file transfer fails after that, the downloader keeps the job ID and can ask for its link again for 24 hours after completion.

## Resume a list

Run the same command with the same folder and account. A completed file stays in place. If you run out of credits, the downloader stops starting requests, lets those already in progress finish and shows the payment link. [Packs](https://suprsonic.ai/plans?utm_source=bulk-video-downloader-js&utm_medium=npm) start at $9 for 500 credits, valid for 12 months. After checkout, run the command again.

- `--max-credits` applies to the whole folder, including previous runs and uncertain requests. Pass it on each run. Raising it from 24 to 60 allows 36 more credits if the folder has already used 24. Without the option, there is no local spending limit.
- Keep the private `.suprsonic-downloads` folder with your files. It stores job IDs, retry keys and credit receipts. A lost initial response outside the 24-hour retry window is flagged for review. A deleted or expired file is never silently bought again.
- File names depend on the input, requested format and quality. Videos with the same title save separately. Plain YouTube watch, Shorts and shortened links to the same recording count once. Parameters on other links are preserved.
- `--report` writes a CSV with the source, local path, title, credits used on this run and any error. Keep it private if your URLs are private. A new report gets its own name if `report.csv` exists. A nonzero exit means some files still need attention.
- Upgrading from 0.1.x? That version wrote no receipts. Supply only the URLs still missing from that run.

## Channels, playlists and audio

```bash
npx bulk-video-downloader 'https://www.youtube.com/@NASA/videos' --expand --limit 25 --format mp3 --out ./audio --dry-run
npx bulk-video-downloader 'https://www.youtube.com/@NASA/videos' --expand --limit 25 --format mp3 --out ./audio --max-credits 50
cat links.txt | npx bulk-video-downloader - --quality 1080 --workers 2 --max-credits 60
```

`--expand` sends the channel, playlist or TikTok account link to the free listing service. Read the preview before starting. A live channel can change between runs. For an exact snapshot, save the individual URLs. Video quality can be 360, 480, 720, 1080 or best. Four workers run by default.

## Node.js and TypeScript

```bash
npm install bulk-video-downloader
```

```js
import { readFile } from "node:fs/promises"
import { downloadBatch, extractUrls, planBatch } from "bulk-video-downloader"

const urls = extractUrls(await readFile("links.csv", "utf8"))
const options = { outputDir: "./videos", maxCredits: 24, writeReport: true }
console.log(planBatch(urls, options))
const result = await downloadBatch(urls, options)
console.log(result.succeeded, result.paused, result.creditsUsed, result.reportPath)
if (result.paymentUrl) console.log("Add credits", result.paymentUrl)
```

Use `expandList(channelUrl)` to list a channel for free. `downloadVideo(url)` gets one temporary link. For a durable receipt, use `downloadBatch([url], options)` with an output folder. Without a folder, the limit covers just that invocation and the returned links expire after one hour.

## Assistants and browser downloads

- [Local MCP server](https://github.com/founden-bot/bulk-video-downloader-js/tree/main/mcp) for Claude Code, Codex and Cursor. Choose a folder and credit limit outside the chat.
- [Browser downloader](https://suprsonic.ai/youtube-channel-downloader?utm_source=bulk-video-downloader-js&utm_medium=npm) for a list you want Suprsonic to keep working on after you close your computer.
- [Video download API](https://suprsonic.ai/apis/video-download?utm_source=bulk-video-downloader-js&utm_medium=npm) for single requests and webhooks.

Made by Suprsonic. MIT licensed.
