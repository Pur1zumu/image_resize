import unrarWasmUrl from "node-unrar-js/esm/js/unrar.wasm?url";
import type { UploadCandidate } from "../types";
import { createId } from "./ids";
import { UPLOAD_LIMITS } from "./limits";
export { baseNameWithoutExtension, outputNameFor } from "./names";

export type ExpandedUpload = {
  candidates: UploadCandidate[];
  skipped: number;
  issues: string[];
};

export function isZipName(name: string): boolean {
  return name.toLowerCase().endsWith(".zip");
}

export function isRarName(name: string): boolean {
  return name.toLowerCase().endsWith(".rar");
}

export function isSupportedImageName(name: string): boolean {
  return /\.(png|jpe?g|webp|gif|bmp|tiff?|avif|heic|heif|ico|svg)$/i.test(name);
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || isSupportedImageName(file.name);
}

export async function expandUploadFiles(
  files: FileList | File[],
  maxCandidates: number = UPLOAD_LIMITS.queueItems
): Promise<ExpandedUpload> {
  const candidates: UploadCandidate[] = [];
  const issues: string[] = [];
  let skipped = 0;
  let expandedBytes = 0;
  const incoming = Array.from(files);
  const acceptedFiles = incoming.slice(0, UPLOAD_LIMITS.topLevelFiles);
  const candidateLimit = Math.min(UPLOAD_LIMITS.queueItems, Math.max(0, maxCandidates));

  if (incoming.length > acceptedFiles.length) {
    skipped += incoming.length - acceptedFiles.length;
    issues.push(`单次最多选择 ${UPLOAD_LIMITS.topLevelFiles} 个文件。`);
  }

  for (const file of acceptedFiles) {
    try {
      if (candidates.length >= candidateLimit) {
        skipped += 1;
        issues.push(`队列最多容纳 ${UPLOAD_LIMITS.queueItems} 张图片。`);
        continue;
      }

      if (isImageFile(file)) {
        validateImageBlob(file);
        expandedBytes = reserveExpandedBytes(expandedBytes, file.size);
        candidates.push(createCandidate(file.name, file.name, file.name, "file", file, mimeFromName(file.name, file.type)));
        continue;
      }

      if (isZipName(file.name) || file.type === "application/zip" || file.type === "application/x-zip-compressed") {
        validateArchiveBlob(file);
        const { default: JSZip } = await import("jszip");
        const zip = await JSZip.loadAsync(file);
        const entries = Object.values(zip.files).filter((entry) => !entry.dir);

        if (entries.length > UPLOAD_LIMITS.archiveEntries) {
          throw new Error(`压缩包条目超过 ${UPLOAD_LIMITS.archiveEntries} 个。`);
        }

        const imageEntries = entries.filter((entry) => isSupportedImageName(entry.name));
        skipped += entries.length - imageEntries.length;

        for (const entry of imageEntries) {
          if (candidates.length >= candidateLimit) {
            skipped += imageEntries.length - imageEntries.indexOf(entry);
            issues.push(`队列最多容纳 ${UPLOAD_LIMITS.queueItems} 张图片。`);
            break;
          }

          const declaredSize = zipEntrySize(entry);
          if (declaredSize !== undefined) {
            validateExpandedImageSize(declaredSize);
            reserveExpandedBytes(expandedBytes, declaredSize);
          }

          const bytes = await entry.async("uint8array");
          validateExpandedImageSize(bytes.byteLength);
          expandedBytes = reserveExpandedBytes(expandedBytes, bytes.byteLength);
          const mime = mimeFromName(entry.name);
          const blob = new Blob([copyToArrayBuffer(bytes)], { type: mime });
          candidates.push(
            createCandidate(entry.name.split("/").pop() ?? entry.name, file.name, entry.name, "zip", blob, mime)
          );
        }

        continue;
      }

      if (isRarFile(file)) {
        validateArchiveBlob(file);
        const expanded = await expandRarFile(
          file,
          candidateLimit - candidates.length,
          UPLOAD_LIMITS.expandedBytes - expandedBytes
        );
        candidates.push(...expanded.candidates);
        skipped += expanded.skipped;
        issues.push(...expanded.issues);
        expandedBytes += expanded.candidates.reduce((total, candidate) => total + candidate.inputSize, 0);
        continue;
      }

      skipped += 1;
    } catch (error) {
      issues.push(`${file.name}: ${error instanceof Error ? error.message : "无法读取这个文件。"}`);
    }
  }

  return { candidates, skipped, issues };
}

function createCandidate(
  name: string,
  sourceName: string,
  sourcePath: string,
  sourceKind: "file" | "zip" | "rar",
  fileOrBlob: Blob,
  inputMime: string
): UploadCandidate {
  return {
    id: createId(),
    name,
    sourceName,
    sourcePath,
    sourceKind,
    inputBlob: fileOrBlob,
    inputSize: fileOrBlob.size,
    inputMime,
    inputUrl: URL.createObjectURL(fileOrBlob)
  };
}

function mimeFromName(name: string, fallback = "application/octet-stream"): string {
  const extension = name.split(".").pop()?.toLowerCase();

  switch (extension) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "bmp":
      return "image/bmp";
    case "tif":
    case "tiff":
      return "image/tiff";
    case "avif":
      return "image/avif";
    case "heic":
      return "image/heic";
    case "heif":
      return "image/heif";
    case "ico":
      return "image/x-icon";
    case "svg":
      return "image/svg+xml";
    default:
      return fallback || "application/octet-stream";
  }
}

function isRarFile(file: File): boolean {
  return isRarName(file.name) || file.type === "application/vnd.rar" || file.type === "application/x-rar-compressed";
}

let unrarWasmPromise: Promise<ArrayBuffer> | undefined;

function loadUnrarWasm(): Promise<ArrayBuffer> {
  unrarWasmPromise ??= fetch(unrarWasmUrl).then((response) => {
    if (!response.ok) {
      throw new Error("无法加载 RAR 解包模块。");
    }

    return response.arrayBuffer();
  });

  return unrarWasmPromise;
}

async function expandRarFile(file: File, maxItems: number, maxBytes: number): Promise<ExpandedUpload> {
  const candidates: UploadCandidate[] = [];
  const issues: string[] = [];
  let skipped = 0;
  const { createExtractorFromData } = await import("node-unrar-js/esm/index.esm.js");
  const extractor = await createExtractorFromData({
    wasmBinary: await loadUnrarWasm(),
    data: await file.arrayBuffer()
  });

  const headers = [...extractor.getFileList().fileHeaders];
  const fileHeaders = headers.filter((header) => !header.flags.directory);

  if (fileHeaders.length > UPLOAD_LIMITS.archiveEntries) {
    throw new Error(`压缩包条目超过 ${UPLOAD_LIMITS.archiveEntries} 个。`);
  }

  const imageNames = headers
    .filter((header) => !header.flags.directory && isSupportedImageName(header.name))
    .slice(0, maxItems)
    .map((header) => header.name);
  skipped += headers.filter((header) => !header.flags.directory && !isSupportedImageName(header.name)).length;
  skipped += Math.max(0, headers.filter((header) => !header.flags.directory && isSupportedImageName(header.name)).length - maxItems);

  const declaredBytes = headers
    .filter((header) => imageNames.includes(header.name))
    .reduce((total, header) => total + header.unpSize, 0);

  for (const header of headers.filter((item) => imageNames.includes(item.name))) {
    validateExpandedImageSize(header.unpSize);
  }

  if (declaredBytes > maxBytes) {
    throw new Error("压缩包展开后超过本次可用容量。");
  }

  if (imageNames.length === 0) {
    return { candidates, skipped, issues };
  }

  const extracted = extractor.extract({ files: imageNames });

  for (const item of extracted.files) {
    if (!item.extraction || item.fileHeader.flags.directory) {
      continue;
    }

    const mime = mimeFromName(item.fileHeader.name);
    const blob = new Blob([copyToArrayBuffer(item.extraction)], { type: mime });
    validateExpandedImageSize(blob.size);
    candidates.push(
      createCandidate(
        item.fileHeader.name.split(/[\\/]/).pop() ?? item.fileHeader.name,
        file.name,
        item.fileHeader.name,
        "rar",
        blob,
        mime
      )
    );
  }

  return { candidates, skipped, issues };
}

function copyToArrayBuffer(data: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(data.byteLength);
  new Uint8Array(buffer).set(data);
  return buffer;
}

function validateImageBlob(blob: Blob): void {
  if (blob.size > UPLOAD_LIMITS.inputFileBytes) {
    throw new Error(`单张图片不能超过 ${formatMegabytes(UPLOAD_LIMITS.inputFileBytes)}。`);
  }
}

function validateArchiveBlob(blob: Blob): void {
  if (blob.size > UPLOAD_LIMITS.archiveBytes) {
    throw new Error(`压缩包不能超过 ${formatMegabytes(UPLOAD_LIMITS.archiveBytes)}。`);
  }
}

function validateExpandedImageSize(size: number): void {
  if (size > UPLOAD_LIMITS.inputFileBytes) {
    throw new Error(`压缩包内单张图片不能超过 ${formatMegabytes(UPLOAD_LIMITS.inputFileBytes)}。`);
  }
}

function reserveExpandedBytes(current: number, addition: number): number {
  const next = current + addition;
  if (next > UPLOAD_LIMITS.expandedBytes) {
    throw new Error(`本次展开后的图片总量不能超过 ${formatMegabytes(UPLOAD_LIMITS.expandedBytes)}。`);
  }

  return next;
}

function zipEntrySize(entry: object): number | undefined {
  return (entry as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
}

function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)}MB`;
}
