import type {
  CompressionOptions,
  WorkerCompressRequest,
  WorkerCompressResponse,
  WorkerCompressResult
} from "../types";

type PendingJob = {
  resolve: (result: WorkerCompressResult) => void;
  reject: (error: Error) => void;
};

class CompressorClient {
  private pending = new Map<string, PendingJob>();
  private worker?: Worker;

  compress(fileName: string, buffer: ArrayBuffer, options: CompressionOptions): Promise<WorkerCompressResult> {
    const worker = this.getWorker();
    const jobId = crypto.randomUUID();

    return new Promise((resolve, reject) => {
      this.pending.set(jobId, { resolve, reject });

      const message: WorkerCompressRequest = {
        type: "compress",
        jobId,
        fileName,
        buffer,
        options
      };

      worker.postMessage(message, [buffer]);
    });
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

      if (event.data.type === "complete") {
        job.resolve(event.data.result);
        return;
      }

      job.reject(new Error(event.data.error));
    });

    this.worker.addEventListener("error", (event) => {
      const error = new Error(event.message || "Compression worker failed.");
      for (const job of this.pending.values()) {
        job.reject(error);
      }
      this.pending.clear();
    });

    return this.worker;
  }
}

export const compressorClient = new CompressorClient();

