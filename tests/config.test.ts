import { describe, expect, it } from "vitest";
import { defaultConfig, normalizeAccelerator } from "../electron/services/config";

describe("config", () => {
  it("defaults to Ctrl+Tab", () => {
    expect(defaultConfig().hotkey).toBe("Control+Tab");
  });
  it("normalizes ctrl spelling", () => {
    expect(normalizeAccelerator("ctrl+tab")).toBe("Control+Tab");
  });
});
