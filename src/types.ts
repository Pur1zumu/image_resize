export type SourceKind = "file" | "zip" | "rar";
export type OutputFormat = "png" | "jpg";
export type ResizeMode = "cover" | "contain" | "stretch";
export type CompressionPresetId = "small" | "large";

export type QueueStatus =
  | "queued"
  | "processing"
  | "done"
  | "aggressive"
  | "over-budget"
  | "stale"
  | "failed";

export type CompressionOutcome = "done" | "aggressive" | "over-budget";

export type CompressionOptions = {
  width: number;
  height: number;
  maxBytes: number;
  outputFormat: OutputFormat;
  resizeMode: ResizeMode;
  stripMetadata: boolean;
  colorSteps: number[];
  qualitySteps: number[];
};

export type CompressionPreset = {
  id: CompressionPresetId;
  label: string;
  width: number;
  height: number;
  maxBytes: number;
};

export type UploadCandidate = {
  id: string;
  name: string;
  sourceName: string;
  sourcePath: string;
  sourceKind: SourceKind;
  inputBlob: Blob;
  inputSize: number;
  inputMime: string;
  inputUrl: string;
};

export type QueueItem = UploadCandidate & {
  status: QueueStatus;
  error?: string;
  outputBytes?: ArrayBuffer;
  outputName?: string;
  outputSize?: number;
  outputMime?: string;
  outputFormat?: OutputFormat;
  outputUrl?: string;
  colors?: number;
  quality?: number;
  originalWidth?: number;
  originalHeight?: number;
  outputWidth?: number;
  outputHeight?: number;
  durationMs?: number;
  appliedOptions?: CompressionOptions;
};

export type WorkerCompressRequest = {
  type: "compress";
  jobId: string;
  fileName: string;
  buffer: ArrayBuffer;
  options: CompressionOptions;
};

export type WorkerCompressResult = {
  outputBytes: ArrayBuffer;
  outputName: string;
  outputSize: number;
  outputMime: string;
  outputFormat: OutputFormat;
  colors: number;
  quality?: number;
  outcome: CompressionOutcome;
  originalWidth: number;
  originalHeight: number;
  outputWidth: number;
  outputHeight: number;
  durationMs: number;
};

export type WorkerCompressResponse =
  | {
      type: "complete";
      jobId: string;
      result: WorkerCompressResult;
    }
  | {
      type: "error";
      jobId: string;
      error: string;
    };

export const COMPRESSION_PRESETS: CompressionPreset[] = [
  {
    id: "small",
    label: "162x162 · 16KB",
    width: 162,
    height: 162,
    maxBytes: 16 * 1024
  },
  {
    id: "large",
    label: "360x360 · 300KB",
    width: 360,
    height: 360,
    maxBytes: 300 * 1024
  }
];

export const DEFAULT_OPTIONS: CompressionOptions = {
  width: 162,
  height: 162,
  maxBytes: 16 * 1024,
  outputFormat: "png",
  resizeMode: "cover",
  stripMetadata: true,
  colorSteps: [128, 64, 32, 16, 8, 4, 2],
  qualitySteps: [92, 84, 76, 68, 60, 52, 44, 36, 28, 20]
};
