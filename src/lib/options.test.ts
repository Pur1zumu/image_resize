import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "../types";
import { buildColorSteps, buildQualitySteps, cloneOptions, optionsKey } from "./options";

describe("compression option helpers", () => {
  it("never raises a user-selected JPEG quality", () => {
    expect(buildQualitySteps(50)).toEqual([50, 44, 36, 28, 20]);
    expect(buildQualitySteps(120)[0]).toBe(100);
  });

  it("never raises a user-selected PNG color count", () => {
    expect(buildColorSteps(32)).toEqual([32, 16, 8, 4, 2]);
    expect(buildColorSteps(1)).toEqual([2]);
  });

  it("creates stable snapshots without sharing step arrays", () => {
    const snapshot = cloneOptions(DEFAULT_OPTIONS);
    snapshot.colorSteps[0] = 64;

    expect(DEFAULT_OPTIONS.colorSteps[0]).toBe(128);
    expect(optionsKey(snapshot)).not.toBe(optionsKey(DEFAULT_OPTIONS));
  });
});
