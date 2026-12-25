export declare const VERSION: string;
export declare const DEFAULT_BASE_URL: string;
export declare const KEY_URL: string;

export interface BaseOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface ListedVideo {
  id: string;
  url: string;
  title: string | null;
  duration_seconds: number | null;
  upload_date: string | null;
}

export interface ExpandedListResult {
  url: string;
  title: string | null;
  uploader: string | null;
  most: number | null;
  cut: boolean;
  videos: ListedVideo[];
}

export interface DownloadVideoOptions extends BaseOptions {
  quality?: "360" | "480" | "720" | "1080" | "best";
  format?: "mp4" | "mp3" | "m4a";
  startSeconds?: number;
  endSeconds?: number;
  webhookUrl?: string;
  outputDir?: string;
  outputPath?: string;
  maxWaitMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
}

export interface VideoDownloadResult {
  url: string;
  status: string;
  downloadUrl: string | null;
  expiresAt: string | null;
  filename: string | null;
  filesizeMb: number | null;
  durationSeconds: number | null;
  quality: string;
  format: string;
  title: string | null;
  jobId: string | null;
  creditsUsed: number;
  savedPath: string | null;
}

export interface BatchItemResult {
  ok: boolean;
  url: string;
  status: string;
  downloadUrl: string | null;
  savedPath: string | null;
  title: string | null;
  durationSeconds: number | null;
  creditsUsed: number;
  error: string | null;
}

export interface DownloadBatchOptions extends BaseOptions {
  concurrency?: number;
  quality?: "360" | "480" | "720" | "1080" | "best";
  format?: "mp4" | "mp3" | "m4a";
  outputDir?: string;
  writeReport?: boolean;
  onResult?: (item: BatchItemResult, index: number, total: number) => void | Promise<void>;
  sleepImpl?: (ms: number) => Promise<void>;
}

export interface BatchDownloadResult {
  results: BatchItemResult[];
  total: number;
  succeeded: number;
  failed: number;
  creditsUsed: number;
  reportPath: string | null;
}

export declare function extractUrls(text: string): string[];
export declare function expandList(listUrl: string, options?: { older?: boolean; baseUrl?: string; fetchImpl?: typeof fetch }): Promise<ExpandedListResult>;
export declare function downloadVideo(url: string, options?: DownloadVideoOptions): Promise<VideoDownloadResult>;
export declare function downloadBatch(urls: string[], options?: DownloadBatchOptions): Promise<BatchDownloadResult>;
