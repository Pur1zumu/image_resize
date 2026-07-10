export function createId(prefix = "job"): string {
  if ("crypto" in globalThis) {
    if (typeof globalThis.crypto.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }

    if (typeof globalThis.crypto.getRandomValues === "function") {
      const bytes = new Uint32Array(4);
      globalThis.crypto.getRandomValues(bytes);
      return `${prefix}-${Array.from(bytes, (value) => value.toString(16).padStart(8, "0")).join("")}`;
    }
  }

  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
