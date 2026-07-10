import type { CompressionOptions } from "../types";

const DEFAULT_QUALITY_STEPS = [92, 84, 76, 68, 60, 52, 44, 36, 28, 20];
const DEFAULT_COLOR_STEPS = [128, 64, 32, 16, 8, 4, 2];

export function buildQualitySteps(start: number): number[] {
  const first = clampInteger(start, 1, 100);
  return uniqueDescending([first, ...DEFAULT_QUALITY_STEPS.filter((step) => step < first)]);
}

export function buildColorSteps(start: number): number[] {
  const first = clampInteger(start, 2, 256);
  return uniqueDescending([first, ...DEFAULT_COLOR_STEPS.filter((step) => step < first)]);
}

export function cloneOptions(options: CompressionOptions): CompressionOptions {
  return {
    ...options,
    colorSteps: [...options.colorSteps],
    qualitySteps: [...options.qualitySteps]
  };
}

export function optionsKey(options: CompressionOptions): string {
  return JSON.stringify({
    width: options.width,
    height: options.height,
    maxBytes: options.maxBytes,
    outputFormat: options.outputFormat,
    resizeMode: options.resizeMode,
    stripMetadata: options.stripMetadata,
    colorSteps: options.colorSteps,
    qualitySteps: options.qualitySteps
  });
}

function clampInteger(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function uniqueDescending(values: number[]): number[] {
  return values.filter((value, index) => values.indexOf(value) === index).sort((a, b) => b - a);
}
