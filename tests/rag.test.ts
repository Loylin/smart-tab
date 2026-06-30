import { describe, expect, it } from "vitest";
import { chunkText } from "../electron/services/rag/chunk";
import { buildPrompt } from "../electron/services/conversation";

describe("chunkText", () => {
  it("returns no chunks for empty input", () => expect(chunkText("", 5, 1)).toEqual([]));
  it("splits with overlap", () => {
    const out = chunkText("w1 w2 w3 w4 w5 w6", 4, 1);
    expect(out.map((c) => c.text)).toEqual(["w1 w2 w3 w4", "w4 w5 w6"]);
  });
});

describe("buildPrompt", () => {
  it("returns raw input when no chunks", () => expect(buildPrompt("hello", [])).toBe("hello"));
  it("injects context before question", () => {
    const out = buildPrompt("what is X?", [{ text: "X is docs", sourcePath: "x.md", score: 0.9 }]);
    expect(out).toContain("X is docs");
    expect(out).toContain("x.md");
    expect(out.indexOf("X is docs")).toBeLessThan(out.indexOf("what is X?"));
  });
});
