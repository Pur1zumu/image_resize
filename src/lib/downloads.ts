import type { QueueItem } from "../types";
import { baseNameWithoutExtension } from "./names";

type ArchiveEntry = {
  path: string;
  item: QueueItem;
};

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function downloadImage(item: QueueItem): void {
  if (!item.outputBytes || !item.outputName) {
    return;
  }

  downloadBlob(new Blob([item.outputBytes], { type: item.outputMime ?? "application/octet-stream" }), item.outputName);
}

export async function downloadZip(items: QueueItem[]): Promise<void> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();

  for (const entry of getOutputArchiveEntries(items)) {
    zip.file(entry.path, entry.item.outputBytes!, { compression: "STORE" });
  }

  const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
  downloadBlob(blob, zipFileNameForItems(items));
}

export function getOutputArchiveEntries(items: QueueItem[]): ArchiveEntry[] {
  const completed = items.filter((item) => item.outputBytes && item.outputName);
  const archiveSourceNames = new Set(
    completed
      .filter((item) => item.sourceKind === "zip" || item.sourceKind === "rar")
      .map((item) => item.sourceName)
  );
  const shouldGroupBySource = archiveSourceNames.size > 1 || completed.some((item) => item.sourceKind === "file");
  const usedPaths = new Set<string>();

  return completed.map((item) => ({
    item,
    path: uniqueArchivePath(outputArchivePathFor(item, shouldGroupBySource), usedPaths)
  }));
}

export function zipFileNameForItems(items: QueueItem[]): string {
  const completed = items.filter((item) => item.outputBytes && item.outputName);
  const sourceNames = new Set(completed.map((item) => item.sourceName));
  const archiveItems = completed.filter((item) => item.sourceKind === "zip" || item.sourceKind === "rar");

  if (sourceNames.size === 1 && archiveItems.length === completed.length && archiveItems[0]) {
    return `${baseNameWithoutExtension(archiveItems[0].sourceName)}_compressed.zip`;
  }

  return `image_resize-${new Date().toISOString().slice(0, 10)}.zip`;
}

function outputArchivePathFor(item: QueueItem, shouldGroupBySource: boolean): string {
  const outputName = item.outputName ?? "output";

  if (item.sourceKind !== "zip" && item.sourceKind !== "rar") {
    return normalizeArchivePath(outputName);
  }

  const outputPath = replaceFileName(item.sourcePath, outputName);

  if (!shouldGroupBySource) {
    return outputPath;
  }

  return normalizeArchivePath(`${baseNameWithoutExtension(item.sourceName)}_compressed/${outputPath}`);
}

function replaceFileName(sourcePath: string, outputName: string): string {
  const parts = pathParts(sourcePath);

  if (parts.length === 0) {
    return normalizeArchivePath(outputName);
  }

  parts[parts.length - 1] = outputName;
  return normalizeArchivePath(parts.join("/"));
}

function normalizeArchivePath(path: string): string {
  const normalized = pathParts(path).join("/");
  return normalized || "output";
}

function pathParts(path: string): string[] {
  return path
    .split(/[\\/]/)
    .map((part) => part.trim())
    .filter((part) => part && part !== "." && part !== "..");
}

function uniqueArchivePath(path: string, usedPaths: Set<string>): string {
  let candidate = path;
  let count = 1;

  while (usedPaths.has(candidate)) {
    count += 1;
    candidate = appendPathSuffix(path, count);
  }

  usedPaths.add(candidate);
  return candidate;
}

function appendPathSuffix(path: string, count: number): string {
  const extensionIndex = path.lastIndexOf(".");
  const suffix = `-${count}`;

  if (extensionIndex <= 0) {
    return `${path}${suffix}`;
  }

  return `${path.slice(0, extensionIndex)}${suffix}${path.slice(extensionIndex)}`;
}
