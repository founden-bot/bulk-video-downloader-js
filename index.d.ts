export declare const VERSION: string;
export declare const DEFAULT_BASE_URL: string;
export declare const KEY_URL: string;

export interface BaseOptions {
  signal?: AbortSignal;
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface SignInOptions {
  say?: (words: string) => void;
  /** Gets the link too, and answers whether it opened it (such as openInBrowser). */
  open?: ((link: string) => boolean | Promise<boolean>) | null;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
}

export interface FreeCreditsOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Whether the account's own address may be shown. By default only to a person at a terminal. */
  personal?: boolean;
}

export interface WaitForFreeCreditsOptions extends FreeCreditsOptions {
  say?: (words: string) => void;
  minutes?: number;
  sleep?: (ms: number) => Promise<unknown>;
}

/** Where a sign-in keeps the key of this machine. */
export declare function keyFile(): string;
/** The key an earlier sign-in left on this machine, or an empty string. */
export declare function savedKey(): string;
/** Shows a link through `say`, waits until the person allowed it, keeps the key on this machine and returns it. */
export declare function signIn(options?: SignInOptions): Promise<string>;
/** Opens an https link in this machine's browser and answers whether one took it (never over SSH or without a screen). */
export declare function openInBrowser(link: string): Promise<boolean>;
/** What is left to do before a new account's free credits arrive, or an empty string. */
export declare function freeCreditsStep(options?: FreeCreditsOptions): Promise<string>;
/** Names the confirmation email of a new account and waits for its free credits; false when they have not come. */
export declare function waitForFreeCredits(options?: WaitForFreeCreditsOptions): Promise<boolean>;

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
  jobId?: string | null;
  error: string | null;
}

export interface DownloadBatchOptions extends BaseOptions {
  /** Credits including existing receipts in outputDir. Without outputDir this limits one invocation. */
  maxCredits?: number;
  maxWaitMs?: number;
  agent?: string;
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
  paused: number;
  reason: "budget" | "access" | "rate_limit" | "credits" | "cancelled" | null;
  paymentUrl: string | null;
  availableCredits: number | null;
  creditsUsed: number;
  reportPath: string | null;
}

export interface BatchPlan {
  total: number;
  saved: number;
  blocked: number;
  creditsPerFile: number;
  reservedCredits: number;
  maxNewCredits: number;
  committedCredits: number;
  availableCredits: number | null;
  urls: string[];
}

export declare function planBatch(urls: string[], options?: DownloadBatchOptions): BatchPlan;
export declare function extractUrls(text: string): string[];
export declare function expandList(listUrl: string, options?: { older?: boolean; baseUrl?: string; fetchImpl?: typeof fetch }): Promise<ExpandedListResult>;
export declare function downloadVideo(url: string, options?: DownloadVideoOptions): Promise<VideoDownloadResult>;
export declare function downloadBatch(urls: string[], options?: DownloadBatchOptions): Promise<BatchDownloadResult>;
