import { describe, it, expect } from "bun:test";
import { createIntentGate } from "../../src/transforms/intent-gate.js";

describe("IntentGate prompt transform", () => {
  it("prepends ultrawork directive for 'ulw' and 'ultrawork' (case-insensitive) while leaving normal prompts untouched", () => {
    const gate = createIntentGate();

    const lower = gate.messagesTransform("Please ulw fix auth") as string;
    expect(lower).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");
    expect(lower).toContain("Please ulw fix auth");

    const upper = gate.messagesTransform("ULW refactor database layer") as string;
    expect(upper).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");
    expect(upper).toContain("ULW refactor database layer");

    const fullWord = gate.messagesTransform("Please run Ultrawork on this module") as string;
    expect(fullWord).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");

    const idempotent = gate.messagesTransform(lower) as string;
    expect(idempotent).toBe(lower);

    const normal = gate.messagesTransform("Normal question about the weather");
    expect(normal).toBe("Normal question about the weather");
  });

  it("transforms matching messages in arrays and structured content part arrays", () => {
    const gate = createIntentGate();
    const messages = [
      { role: "user", content: "Normal greeting" },
      { role: "user", content: "Please ulw check memory leak" },
      {
        role: "user",
        content: [{ type: "text", text: "ulw verify all edge cases" }],
      },
    ];

    const result = gate.messagesTransform(messages) as Array<{
      role: string;
      content: string | Array<{ type: string; text: string }>;
    }>;
    expect(result[0]!.content).toBe("Normal greeting");
    expect(result[1]!.content as string).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");
    expect(result[1]!.content as string).toContain("Please ulw check memory leak");
    expect((result[2]!.content as Array<{ type: string; text: string }>)[0]!.text).toContain(
      "[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]"
    );
  });
});
