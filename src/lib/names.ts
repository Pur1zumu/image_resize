import type { OutputFormat } from "../types";

export function baseNameWithoutExtension(path: string): string {
  const fileName = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  return fileName.replace(/\.[^.]+$/, "");
}

export function outputNameFor(inputName: string, aggressive: boolean, outputFormat: OutputFormat): string {
  const baseName = baseNameWithoutExtension(inputName);
  const suffix = aggressive ? "_compressed_aggro" : "_compressed";

  return `${baseName}${suffix}.${outputFormat}`;
}
