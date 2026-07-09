import JSZip from "jszip";
import unrarWasmUrl from "node-unrar-js/esm/js/unrar.wasm?url";
import type { UploadCandidate } from "../types";
export { baseNameWithoutExtension, outputNameFor } from "./names";

export type ExpandedUpload = {
  candidates: UploadCandidate[];
  skipped: number;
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

export async function expandUploadFiles(files: FileList | File[]): Promise<ExpandedUpload> {
  const candidates: UploadCandidate[] = [];
  let skipped = 0;

  for (const file of Array.from(files)) {
    if (isImageFile(file)) {
      candidates.push(await createCandidate(file.name, file.name, file.name, "file", file, mimeFromName(file.name, file.type)));
      continue;
    }

    if (isZipName(file.name) || file.type === "application/zip" || file.type === "application/x-zip-compressed") {
      const zip = await JSZip.loadAsync(file);
      const imageEntries = Object.values(zip.files).filter((entry) => !entry.dir && isSupportedImageName(entry.name));
      skipped += Object.values(zip.files).filter((entry) => !entry.dir && !isSupportedImageName(entry.name)).length;

      for (const entry of imageEntries) {
        const bytes = await entry.async("uint8array");
        const mime = mimeFromName(entry.name);
        const blob = new Blob([copyToArrayBuffer(bytes)], { type: mime });
        candidates.push(
          await createCandidate(
            entry.name.split("/").pop() ?? entry.name,
            file.name,
            entry.name,
            "zip",
            blob,
            mime
          )
        );
      }

      continue;
    }

    if (isRarFile(file)) {
      const expanded = await expandRarFile(file);
      candidates.push(...expanded.candidates);
      skipped += expanded.skipped;
      continue;
    }

    skipped += 1;
  }

  return { candidates, skipped };
}

async function createCandidate(
  name: string,
  sourceName: string,
  sourcePath: string,
  sourceKind: "file" | "zip" | "rar",
  fileOrBlob: Blob,
  inputMime: string
): Promise<UploadCandidate> {
  const inputBytes = await fileOrBlob.arrayBuffer();

  return {
    id: createId(),
    name,
    sourceName,
    sourcePath,
    sourceKind,
    inputBytes,
    inputSize: inputBytes.byteLength,
    inputMime,
    inputUrl: URL.createObjectURL(new Blob([inputBytes], { type: inputMime }))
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

async function expandRarFile(file: File): Promise<ExpandedUpload> {
  const candidates: UploadCandidate[] = [];
  let skipped = 0;
  const { createExtractorFromData } = await import("node-unrar-js/esm/index.esm.js");
  const extractor = await createExtractorFromData({
    wasmBinary: await loadUnrarWasm(),
    data: await file.arrayBuffer()
  });

  const headers = [...extractor.getFileList().fileHeaders];
  const imageNames = headers
    .filter((header) => !header.flags.directory && isSupportedImageName(header.name))
    .map((header) => header.name);
  skipped += headers.filter((header) => !header.flags.directory && !isSupportedImageName(header.name)).length;

  if (imageNames.length === 0) {
    return { candidates, skipped };
  }

  const extracted = extractor.extract({ files: imageNames });

  for (const item of extracted.files) {
    if (!item.extraction || item.fileHeader.flags.directory) {
      continue;
    }

    const mime = mimeFromName(item.fileHeader.name);
    const blob = new Blob([copyToArrayBuffer(item.extraction)], { type: mime });
    candidates.push(
      await createCandidate(
        item.fileHeader.name.split(/[\\/]/).pop() ?? item.fileHeader.name,
        file.name,
        item.fileHeader.name,
        "rar",
        blob,
        mime
      )
    );
  }

  return { candidates, skipped };
}

function copyToArrayBuffer(data: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(data.byteLength);
  new Uint8Array(buffer).set(data);
  return buffer;
}

function createId(): string {
  if ("crypto" in globalThis && "randomUUID" in globalThis.crypto) {
    return globalThis.crypto.randomUUID();
  }

  return `file-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
