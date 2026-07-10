import type {
  CompressionOptions,
  WorkerCompressRequest,
  WorkerCompressResponse,
  WorkerCompressResult
} from "../types";
import { createId } from "./ids";
import { COMPRESSION_TIMEOUT_MS } from "./limits";

type PendingJob = {
  resolve: (result: WorkerCompressResult) => void;
  reject: (error: Error) => void;
  timeoutId: ReturnType<typeof setTimeout>;
};

export class CompressionCancelledError extends Error {
  constructor(message = "压缩已取消。") {
    super(message);
    this.name = "CompressionCancelledError";
  }
}

export class CompressorClient {
  private pending = new Map<string, PendingJob>();
  private worker?: Worker;

  compress(fileName: string, buffer: ArrayBuffer, options: CompressionOptions): Promise<WorkerCompressResult> {
    const worker = this.getWorker();
    const jobId = createId("compress");

    return new Promise((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        this.resetWorker(new Error("压缩超时，处理引擎已重置。"));
      }, COMPRESSION_TIMEOUT_MS);

      this.pending.set(jobId, { resolve, reject, timeoutId });

      const message: WorkerCompressRequest = {
        type: "compress",
        jobId,
        fileName,
        buffer,
        options
      };

      try {
        worker.postMessage(message, [buffer]);
      } catch (error) {
        clearTimeout(timeoutId);
        this.pending.delete(jobId);
        reject(error instanceof Error ? error : new Error("无法启动压缩任务。"));
      }
    });
  }

  cancelAll(): void {
    this.resetWorker(new CompressionCancelledError());
  }

  private getWorker(): Worker {
    if (this.worker) {
      return this.worker;
    }

    this.worker = new Worker(new URL("../workers/compress.worker.ts", import.meta.url), {
      type: "module"
    });

    this.worker.addEventListener("message", (event: MessageEvent<WorkerCompressResponse>) => {
      const job = this.pending.get(event.data.jobId);

      if (!job) {
        return;
      }

      this.pending.delete(event.data.jobId);
      clearTimeout(job.timeoutId);

      if (event.data.type === "complete") {
        job.resolve(event.data.result);
        return;
      }

      job.reject(new Error(event.data.error));
    });

    this.worker.addEventListener("error", (event) => {
      event.preventDefault();
      this.resetWorker(new Error(event.message || "压缩引擎运行失败。"));
    });

    this.worker.addEventListener("messageerror", () => {
      this.resetWorker(new Error("压缩引擎返回了无法读取的数据。"));
    });

    return this.worker;
  }

  private resetWorker(error: Error): void {
    this.worker?.terminate();
    this.worker = undefined;

    for (const job of this.pending.values()) {
      clearTimeout(job.timeoutId);
      job.reject(error);
    }

    this.pending.clear();
  }
}

export const compressorClient = new CompressorClient();
