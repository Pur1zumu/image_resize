import {
  AlphaAction,
  DitherMethod,
  Gravity,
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
import { UPLOAD_LIMITS } from "../lib/limits";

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
  magickReady ??= initializeImageMagick(new URL(magickWasmUrl, workerSelf.location.href)).catch((error) => {
    magickReady = undefined;
    throw error;
  });
  return magickReady;
}

function compressImage(fileName: string, buffer: ArrayBuffer, options: CompressionOptions): WorkerCompressResult {
  const startedAt = performance.now();
  const input = new Uint8Array(buffer);

  return ImageMagick.read(input, (image) => {
    const originalWidth = image.width;
    const originalHeight = image.height;
    validateCompressionRequest(originalWidth, originalHeight, options);
    const best = image.clone((prepared) => {
      prepareImage(prepared, options);
      return options.outputFormat === "jpg" ? encodeJpg(prepared, options) : encodePng(prepared, options);
    });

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

  if (options.resizeMode === "stretch") {
    geometry.ignoreAspectRatio = true;
    image.resize(geometry);
  } else if (options.resizeMode === "cover") {
    geometry.fillArea = true;
    image.resize(geometry);
    image.crop(options.width, options.height, Gravity.Center);
    image.resetPage();
  } else {
    image.resize(geometry);
    const background = options.outputFormat === "jpg" ? MagickColors.White : MagickColors.Transparent;
    image.extent(geometry, Gravity.Center, background);
  }

  if (options.stripMetadata) {
    image.strip();
  }
}

function validateCompressionRequest(
  originalWidth: number,
  originalHeight: number,
  options: CompressionOptions
): void {
  const { targetDimension, targetPixels, imagePixels } = UPLOAD_LIMITS;

  if (originalWidth <= 0 || originalHeight <= 0 || originalWidth * originalHeight > imagePixels) {
    throw new Error(`图片像素超过 ${formatPixels(imagePixels)} 的处理上限。`);
  }

  if (
    !Number.isInteger(options.width) ||
    !Number.isInteger(options.height) ||
    options.width < 1 ||
    options.height < 1 ||
    options.width > targetDimension ||
    options.height > targetDimension ||
    options.width * options.height > targetPixels
  ) {
    throw new Error(`目标尺寸超过 ${targetDimension}px 或 ${formatPixels(targetPixels)} 的处理上限。`);
  }

  if (!Number.isFinite(options.maxBytes) || options.maxBytes < 1) {
    throw new Error("字节上限必须大于 0。");
  }
}

function formatPixels(value: number): string {
  return `${Math.round(value / 1_000_000)}MP`;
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
