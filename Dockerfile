# Bulk cloud video downloader for YouTube, TikTok (no watermark), Instagram Reels, Facebook, X & 1,000+ sites.
# Concurrent worker pool, channel/playlist expansion, CSV report, zero local proxies or yt-dlp maintenance.
FROM node:22-alpine

WORKDIR /app
COPY package.json index.js queue.js index.d.ts LICENSE README.md ./
COPY bin ./bin
RUN chmod +x /app/bin/cli.js \
    && ln -s /app/bin/cli.js /usr/local/bin/bulk-video-downloader \
    && mkdir -p /videos && chown node:node /videos

USER node
WORKDIR /videos
ENTRYPOINT ["bulk-video-downloader"]
CMD ["--help"]
