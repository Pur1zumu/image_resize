export const UPLOAD_LIMITS = {
  topLevelFiles: 100,
  queueItems: 500,
  inputFileBytes: 100 * 1024 * 1024,
  archiveBytes: 200 * 1024 * 1024,
  archiveEntries: 1_000,
  expandedBytes: 500 * 1024 * 1024,
  imagePixels: 40_000_000,
  targetDimension: 8_192,
  targetPixels: 40_000_000
} as const;

export const COMPRESSION_TIMEOUT_MS = 90_000;
