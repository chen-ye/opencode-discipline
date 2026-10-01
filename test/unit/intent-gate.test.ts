import { describe, it, expect } from "bun:test";
import { createIntentGate } from "../../src/transforms/intent-gate";

describe("IntentGate prompt transform", () => {
  it("#given prompt with 'ulw' #when transformed #then prepends ultrawork directive", () => {
    const gate = createIntentGate();
    const prompt = "Please ulw fix auth";
    const result = gate.messagesTransform(prompt);
    
    expect(result).toBeTypeOf("string");
    expect(result as string).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");
    expect(result as string).toContain("Please ulw fix auth");
  });

  it("#given prompt with uppercase 'ULW' #when transformed #then case-insensitively matches and transforms", () => {
    const gate = createIntentGate();
    const prompt = "ULW refactor database layer";
    const result = gate.messagesTransform(prompt);
    
    expect(result as string).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");
    expect(result as string).toContain("ULW refactor database layer");
  });

  it("#given prompt with 'Ultrawork' #when transformed #then case-insensitively matches and transforms", () => {
    const gate = createIntentGate();
    const prompt = "Please run Ultrawork on this module";
    const result = gate.messagesTransform(prompt);
    
    expect(result as string).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");
    expect(result as string).toContain("Please run Ultrawork on this module");
  });

  it("#given normal question without keyword #when transformed #then returns untouched", () => {
    const gate = createIntentGate();
    const prompt = "Normal question about the weather";
    const result = gate.messagesTransform(prompt);
    
    expect(result).toBe(prompt);
  });

  it("#given chat.message context object #when chatMessage called #then updates message in place", () => {
    const gate = createIntentGate();
    const context = { message: "Please ulw fix bug" };
    gate.chatMessage(context);

    expect(context.message).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");
    expect(context.message).toContain("Please ulw fix bug");
  });

  it("#given array of message objects #when messagesTransform called #then transforms matching message content", () => {
    const gate = createIntentGate();
    const messages = [
      { role: "user", content: "Normal greeting" },
      { role: "user", content: "Please ulw check memory leak" }
    ];

    const result = messagesTransformWithGate(gate, messages) as Array<{ role: string; content: string }>;
    expect(result[0].content).toBe("Normal greeting");
    expect(result[1].content).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");
    expect(result[1].content).toContain("Please ulw check memory leak");
  });
});

function messagesTransformWithGate(gate: ReturnType<typeof createIntentGate>, messages: unknown) {
  return gate.messagesTransform(messages);
}
