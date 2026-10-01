import { describe, it, expect } from "bun:test";
import { createToolOutputTruncator } from "../../src/guards/output-truncator";

describe("toolOutputTruncator", () => {
  it("returns 40,000-byte output string unmodified", () => {
    const truncator = createToolOutputTruncator(50_000);
    const content = "a".repeat(40_000);
    const context = {
      tool: "read",
      args: { filePath: "test.txt" },
      result: content,
    };

    truncator.afterToolExecute(context);

    expect(context.result).toBe(content);
    expect(Buffer.byteLength(context.result, "utf8")).toBe(40_000);
  });

  it("truncates 60,000-byte output string to <= 50,100 bytes containing truncation notice", () => {
    const truncator = createToolOutputTruncator(50_000);
    const content = "a".repeat(60_000);
    const context = {
      tool: "read",
      args: { filePath: "test.txt" },
      result: content,
    };

    truncator.afterToolExecute(context);

    const byteLen = Buffer.byteLength(context.result, "utf8");
    expect(byteLen).toBeLessThanOrEqual(50_100);
    expect(context.result).toContain("[Output truncated by guardrail:");
  });

  it("handles object results with content property", () => {
    const truncator = createToolOutputTruncator(50_000);
    const content = "b".repeat(60_000);
    const context = {
      tool: "custom",
      args: {},
      result: { content },
    };

    truncator.afterToolExecute(context);

    const byteLen = Buffer.byteLength(context.result.content, "utf8");
    expect(byteLen).toBeLessThanOrEqual(50_100);
    expect(context.result.content).toContain("[Output truncated by guardrail:");
  });
});
