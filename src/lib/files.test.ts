import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import type { QueueItem } from "../types";
import { UPLOAD_LIMITS } from "./limits";
import { getOutputArchiveEntries, zipFileNameForItems } from "./downloads";
import { baseNameWithoutExtension, expandUploadFiles, isRarName, isSupportedImageName, isZipName, outputNameFor } from "./files";

describe("file helpers", () => {
  it("recognizes image and zip names case-insensitively", () => {
    expect(isSupportedImageName("Icon.PNG")).toBe(true);
    expect(isSupportedImageName("photo.JPEG")).toBe(true);
    expect(isSupportedImageName("render.WEBP")).toBe(true);
    expect(isZipName("assets.ZIP")).toBe(true);
    expect(isRarName("assets.RAR")).toBe(true);
    expect(isSupportedImageName("readme.txt")).toBe(false);
  });

  it("builds output names for selected formats", () => {
    expect(baseNameWithoutExtension("nested/icon_home.png")).toBe("icon_home");
    expect(outputNameFor("logo.png", false, "png")).toBe("logo_compressed.png");
    expect(outputNameFor("badge@2x.png", true, "jpg")).toBe("badge@2x_compressed_aggro.jpg");
  });

  it("extracts image files from zip uploads and skips other files", async () => {
    const zip = new JSZip();
    zip.file("icons/home.png", new Uint8Array([137, 80, 78, 71]));
    zip.file("photos/avatar.jpg", new Uint8Array([255, 216, 255]));
    zip.file("notes/readme.txt", "ignored");
    const blob = await zip.generateAsync({ type: "blob" });
    const file = new File([blob], "assets.zip", { type: "application/zip" });

    const expanded = await expandUploadFiles([file]);

    expect(expanded.candidates).toHaveLength(2);
    expect(expanded.candidates[0].name).toBe("home.png");
    expect(expanded.candidates[0].sourceName).toBe("assets.zip");
    expect(expanded.skipped).toBe(1);
    expect(expanded.issues).toEqual([]);
  });

  it("keeps valid files when a later archive is corrupt", async () => {
    const image = new File([new Uint8Array([137, 80, 78, 71])], "valid.png", { type: "image/png" });
    const brokenZip = new File(["not a zip"], "broken.zip", { type: "application/zip" });

    const expanded = await expandUploadFiles([image, brokenZip]);

    expect(expanded.candidates.map((candidate) => candidate.name)).toEqual(["valid.png"]);
    expect(expanded.issues[0]).toContain("broken.zip");
  });

  it("rejects oversized images before reading their bytes", async () => {
    const image = new File(["small"], "oversized.png", { type: "image/png" });
    Object.defineProperty(image, "size", { value: UPLOAD_LIMITS.inputFileBytes + 1 });

    const expanded = await expandUploadFiles([image]);

    expect(expanded.candidates).toHaveLength(0);
    expect(expanded.issues[0]).toContain("100MB");
  });

  it("keeps archive folders when creating a zip download from one uploaded archive", () => {
    const entries = getOutputArchiveEntries([
      queueItem({
        name: "home.png",
        sourceName: "assets.zip",
        sourcePath: "icons/home.png",
        sourceKind: "zip",
        outputName: "home_compressed.png"
      }),
      queueItem({
        name: "avatar.jpg",
        sourceName: "assets.zip",
        sourcePath: "photos/avatar.jpg",
        sourceKind: "zip",
        outputName: "avatar_compressed.jpg"
      })
    ]);

    expect(entries.map((entry) => entry.path)).toEqual([
      "icons/home_compressed.png",
      "photos/avatar_compressed.jpg"
    ]);
    expect(zipFileNameForItems(entries.map((entry) => entry.item))).toBe("assets_compressed.zip");
  });

  it("groups archive outputs by source when downloads mix files and archives", () => {
    const entries = getOutputArchiveEntries([
      queueItem({
        name: "home.png",
        sourceName: "assets.zip",
        sourcePath: "icons/home.png",
        sourceKind: "zip",
        outputName: "home_compressed.png"
      }),
      queueItem({
        name: "loose.png",
        sourceName: "loose.png",
        sourcePath: "loose.png",
        sourceKind: "file",
        outputName: "loose_compressed.png"
      })
    ]);

    expect(entries.map((entry) => entry.path)).toEqual([
      "assets_compressed/icons/home_compressed.png",
      "loose_compressed.png"
    ]);
  });

  it("avoids path collisions inside generated zip downloads", () => {
    const entries = getOutputArchiveEntries([
      queueItem({ outputName: "icon_compressed.png" }),
      queueItem({ outputName: "icon_compressed.png" }),
      queueItem({ outputName: "icon_compressed-2.png" })
    ]);

    expect(entries.map((entry) => entry.path)).toEqual([
      "icon_compressed.png",
      "icon_compressed-2.png",
      "icon_compressed-2-2.png"
    ]);
  });
});

function queueItem(overrides: Partial<QueueItem>): QueueItem {
  return {
    id: crypto.randomUUID(),
    name: "image.png",
    sourceName: "image.png",
    sourcePath: "image.png",
    sourceKind: "file",
    inputBlob: new Blob([new Uint8Array([0])], { type: "image/png" }),
    inputSize: 1,
    inputMime: "image/png",
    inputUrl: "",
    status: "done",
    outputBytes: new ArrayBuffer(1),
    outputName: "image_compressed.png",
    outputSize: 1,
    outputMime: "image/png",
    outputFormat: "png",
    ...overrides
  };
}
