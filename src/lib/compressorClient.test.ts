import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_OPTIONS } from "../types";
import { CompressionCancelledError, CompressorClient } from "./compressorClient";

class FakeWorker {
  static instances: FakeWorker[] = [];
  terminated = false;
  listeners = new Map<string, Set<EventListener>>();

  constructor() {
    FakeWorker.instances.push(this);
  }

  addEventListener(type: string, listener: EventListener): void {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  postMessage(): void {}

  terminate(): void {
    this.terminated = true;
  }
}

describe("CompressorClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeWorker.instances = [];
  });

  it("cancels pending jobs and creates a fresh worker for the next batch", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const client = new CompressorClient();
    const first = client.compress("first.png", new ArrayBuffer(1), DEFAULT_OPTIONS);

    client.cancelAll();

    await expect(first).rejects.toBeInstanceOf(CompressionCancelledError);
    expect(FakeWorker.instances[0].terminated).toBe(true);

    const second = client.compress("second.png", new ArrayBuffer(1), DEFAULT_OPTIONS);
    expect(FakeWorker.instances).toHaveLength(2);

    client.cancelAll();
    await expect(second).rejects.toBeInstanceOf(CompressionCancelledError);
  });
});
