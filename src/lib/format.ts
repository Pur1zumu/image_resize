export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) {
    return "-";
  }

  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const kilobytes = bytes / 1024;

  if (kilobytes < 1024) {
    return `${kilobytes >= 10 ? kilobytes.toFixed(0) : kilobytes.toFixed(1)} KB`;
  }

  const megabytes = kilobytes / 1024;
  return `${megabytes >= 10 ? megabytes.toFixed(1) : megabytes.toFixed(2)} MB`;
}

export function formatDuration(ms?: number): string {
  if (!ms) {
    return "-";
  }

  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }

  return `${(ms / 1000).toFixed(1)} s`;
}

export function formatRatio(inputSize: number, outputSize?: number): string {
  if (!outputSize || inputSize <= 0) {
    return "-";
  }

  const delta = 1 - outputSize / inputSize;
  return `${Math.max(0, delta * 100).toFixed(0)}%`;
}

