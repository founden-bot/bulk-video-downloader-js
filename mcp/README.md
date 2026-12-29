# Bulk Video Downloader MCP

Give Claude Code, Codex, Cursor or another MCP client a list of videos to save as MP4, MP3 or M4A. The files arrive in a folder you choose on the computer running the server. You set the credit limit outside the chat. The assistant can preview a list, start it, check progress and stop it.

## Connect

Use Node.js 20 or later. Sign in once in your terminal, or provide `SUPRSONIC_API_KEY` through your client's secret settings. Keep the key out of chat. [New accounts](https://suprsonic.ai/get-api-key?utm_source=bulk-video-downloader-mcp&utm_medium=npm) get 25 free credits after email confirmation.

```bash
npx bulk-video-downloader login
claude mcp add --transport stdio video-files -- npx -y bulk-video-downloader-mcp --out "$HOME/suprsonic-media" --max-credits 24
```

For Codex, use this registration command instead.

```bash
codex mcp add video-files -- npx -y bulk-video-downloader-mcp --out "$HOME/suprsonic-media" --max-credits 24
```

For a client with JSON settings, replace the example folder with an absolute path on your machine.

```json
{
  "mcpServers": {
    "video-files": {
      "command": "npx",
      "args": ["-y", "bulk-video-downloader-mcp", "--out", "/absolute/path/to/videos", "--max-credits", "24"]
    }
  }
}
```

Registry clients can set `SUPRSONIC_DOWNLOAD_DIR` and `SUPRSONIC_MAX_CREDITS` instead of command arguments. Use a dedicated folder only you control. The server requires both settings and accepts neither from tools. A limit of 0 permits previews without new spending.

## Try a list

> Preview these links as MP3 files. Tell me the cost and how many files are already saved. Wait for my go-ahead before downloading.

Paste individual links you have permission to download. A local preview costs nothing. Each successful MP3 or M4A costs 2 credits, each MP4 costs 3. So 24 credits cover twelve audio files or eight videos. Suprsonic receives the links when downloads start. No browser cookies or local FFmpeg installation are needed.

| Tool | Result |
| --- | --- |
| `plan_downloads` | Unique file count, credit estimate, remaining folder allowance and plan ID |
| `save_downloads` | Starts that plan and immediately returns its state |
| `download_status` | Progress, credits, report path and any checkout link. Pass offset and count for individual file paths. |
| `stop_downloads` | Stops issuing work. A request already with Suprsonic can still complete. |

The server runs while your client is connected. Reconnect and preview the same links to resume. Completed files stay put, even if the order changes. The limit covers prior runs in the same folder. The hidden `.suprsonic-downloads` directory holds the receipts. Keep it with the files.

If your account runs out, use the checkout link in the status, then preview and start again. [Credit packs](https://suprsonic.ai/plans?utm_source=bulk-video-downloader-mcp&utm_medium=npm) start at $9 for 500 credits. A purchase leaves the folder limit unchanged. Increase that setting yourself if needed.

A failed API call costs nothing. If the network drops after a file link was delivered, the original job can give the file again for 24 hours after completion. After expiry, the downloader flags the file for review. Keep CSV reports private because they contain source URLs.

For playlists or CSV input, use the [command line downloader](https://github.com/founden-bot/bulk-video-downloader-js). For individual temporary links without a local installation, see the [hosted video MCP server](https://suprsonic.ai/compare/video-download-mcp-server?utm_source=bulk-video-downloader-mcp&utm_medium=npm).
