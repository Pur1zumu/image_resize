import {
  AlphaAction,
  DitherMethod,
  ImageMagick,
  MagickColors,
  MagickFormat,
  MagickGeometry,
  QuantizeSettings,
  initializeImageMagick
} from "@imagemagick/magick-wasm";
import type { IMagickImage } from "@imagemagick/magick-wasm";
import magickWasmUrl from "@imagemagick/magick-wasm/magick.wasm?url";
import type {
  CompressionOptions,
  CompressionOutcome,
  WorkerCompressRequest,
  WorkerCompressResponse,
  WorkerCompressResult
} from "../types";
import { outputNameFor } from "../lib/names";

let magickReady: Promise<void> | undefined;

const workerSelf = self as unknown as {
  location: Location;
  addEventListener(type: "message", listener: (event: MessageEvent<WorkerCompressRequest>) => void): void;
  postMessage(message: WorkerCompressResponse, transfer?: Transferable[]): void;
};

workerSelf.addEventListener("message", async (event: MessageEvent<WorkerCompressRequest>) => {
  if (event.data.type !== "compress") {
    return;
  }

  try {
    await ensureMagick();
    const result = compressImage(event.data.fileName, event.data.buffer, event.data.options);
    const response: WorkerCompressResponse = {
      type: "complete",
      jobId: event.data.jobId,
      result
    };

    workerSelf.postMessage(response, [result.outputBytes]);
  } catch (error) {
    const response: WorkerCompressResponse = {
      type: "error",
      jobId: event.data.jobId,
      error: error instanceof Error ? error.message : "无法压缩这张图片。"
    };

    workerSelf.postMessage(response);
  }
});

function ensureMagick(): Promise<void> {
  magickReady ??= initializeImageMagick(new URL(magickWasmUrl, workerSelf.location.href));
  return magickReady;
}

function compressImage(fileName: string, buffer: ArrayBuffer, options: CompressionOptions): WorkerCompressResult {
  const startedAt = performance.now();
  const input = new Uint8Array(buffer);

  return ImageMagick.read(input, (image) => {
    const originalWidth = image.width;
    const originalHeight = image.height;
    const best = options.outputFormat === "jpg" ? encodeJpg(image, options) : encodePng(image, options);

    if (!best) {
      throw new Error("没有生成可用输出。");
    }

    const outcome: CompressionOutcome =
      best.bytes.byteLength <= options.maxBytes
        ? best.aggressive
          ? "aggressive"
          : "done"
        : "over-budget";

    return {
      outputBytes: best.bytes,
      outputName: outputNameFor(fileName, outcome !== "done", options.outputFormat),
      outputSize: best.bytes.byteLength,
      outputMime: options.outputFormat === "jpg" ? "image/jpeg" : "image/png",
      outputFormat: options.outputFormat,
      colors: best.colors,
      quality: best.quality,
      outcome,
      originalWidth,
      originalHeight,
      outputWidth: best.outputWidth,
      outputHeight: best.outputHeight,
      durationMs: performance.now() - startedAt
    };
  });
}

function encodePng(image: IMagickImage, options: CompressionOptions): EncodedAttempt | undefined {
  let best: EncodedAttempt | undefined;

  for (const colors of options.colorSteps) {
    const attempt = image.clone((clone) => {
      prepareImage(clone, options);

      clone.depth = 8;
      clone.settings.depth = 8;
      clone.settings.setDefine(MagickFormat.Png, "compression-filter", 5);
      clone.settings.setDefine(MagickFormat.Png, "compression-level", 9);
      clone.settings.setDefine(MagickFormat.Png, "compression-strategy", 1);
      clone.settings.setDefine(MagickFormat.Png, "bit-depth", 8);

      const quantize = new QuantizeSettings();
      quantize.colors = colors;
      quantize.ditherMethod = DitherMethod.No;
      clone.quantize(quantize);

      const bytes = clone.write(MagickFormat.Png8, (data) => copyToArrayBuffer(data));

      return {
        bytes,
        colors,
        outputWidth: clone.width,
        outputHeight: clone.height,
        aggressive: colors !== options.colorSteps[0]
      };
    });

    if (!best || attempt.bytes.byteLength < best.bytes.byteLength) {
      best = attempt;
    }

    if (attempt.bytes.byteLength <= options.maxBytes) {
      break;
    }
  }

  return best;
}

function encodeJpg(image: IMagickImage, options: CompressionOptions): EncodedAttempt | undefined {
  let best: EncodedAttempt | undefined;

  for (const quality of options.qualitySteps) {
    const attempt = image.clone((clone) => {
      prepareImage(clone, options);

      clone.backgroundColor = MagickColors.White;
      clone.alpha(AlphaAction.Remove);
      clone.quality = quality;

      const bytes = clone.write(MagickFormat.Jpeg, (data) => copyToArrayBuffer(data));

      return {
        bytes,
        colors: 0,
        quality,
        outputWidth: clone.width,
        outputHeight: clone.height,
        aggressive: quality !== options.qualitySteps[0]
      };
    });

    if (!best || attempt.bytes.byteLength < best.bytes.byteLength) {
      best = attempt;
    }

    if (attempt.bytes.byteLength <= options.maxBytes) {
      break;
    }
  }

  return best;
}

function prepareImage(image: IMagickImage, options: CompressionOptions): void {
  image.autoOrient();

  const geometry = new MagickGeometry(options.width, options.height);
  geometry.ignoreAspectRatio = options.forceResize;
  image.resize(geometry);

  if (options.stripMetadata) {
    image.strip();
  }
}

type EncodedAttempt = {
  bytes: ArrayBuffer;
  colors: number;
  quality?: number;
  outputWidth: number;
  outputHeight: number;
  aggressive: boolean;
};

function copyToArrayBuffer(data: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(data.byteLength);
  new Uint8Array(buffer).set(data);
  return buffer;
}
