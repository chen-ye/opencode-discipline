import { describe, it, expect } from "bun:test";
import { transformToolResultText } from "../../src/utils/tool-result-text.js";

describe("transformToolResultText", () => {
  it("transforms plain string results", () => {
    const res = transformToolResultText("hello", (t) => `${t} world`);
    expect(res).toEqual({ result: "hello world", changed: true });
  });

  it("transforms object results with string content while leaving structured output untouched", () => {
    const res1 = transformToolResultText(
      { content: "abc", output: { content: "raw-structured-output" } },
      (t) => `${t}!`
    );
    expect(res1.changed).toBe(true);
    expect((res1.result as { content: string }).content).toBe("abc!");
    expect((res1.result as { output: { content: string } }).output.content).toBe(
      "raw-structured-output"
    );
  });

  it("appends a separate text block in content arrays while leaving content[0] and binary file parts untouched", () => {
    const pdfDataUri = `data:application/pdf;base64,${"A".repeat(80_000)}`;
    const input = {
      output: { type: "file", encoding: "base64", content: "A".repeat(80_000) },
      content: [
        { type: "text", text: "PDF read successfully" },
        {
          type: "file",
          uri: pdfDataUri,
          mime: "application/pdf",
          name: "/tmp/opencode/sample-deck.pdf",
        },
      ],
    };

    const { changed } = transformToolResultText(input, (t) => `${t}\n\n[verified]`);
    expect(changed).toBe(true);
    expect(input.content).toHaveLength(3);
    expect(input.content[0]?.text).toBe("PDF read successfully");
    expect(input.content[1]?.uri).toBe(pdfDataUri);
    expect(input.content[2]).toEqual({ type: "text", text: "[verified]" });
    expect(input.output.content).toBe("A".repeat(80_000));
  });
});
