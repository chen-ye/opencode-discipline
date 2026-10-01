import { describe, it, expect } from "bun:test";
import { createCompactionPreserver, COMPACTION_DIRECTIVE } from "../../src/transforms/compaction";
import { type SessionCompactingEvent } from "../../src/types";

describe("compaction preserver transform", () => {
  it("appends compaction directive when event.system is undefined", () => {
    const preserver = createCompactionPreserver();
    const event: SessionCompactingEvent = {
      sessionID: "ses_123",
    };

    preserver.onCompacting(event);

    expect(event.system).toBe(COMPACTION_DIRECTIVE);
  });

  it("appends compaction directive when event.system is empty or whitespace", () => {
    const preserver = createCompactionPreserver();
    const event: SessionCompactingEvent = {
      sessionID: "ses_123",
      system: "   ",
    };

    preserver.onCompacting(event);

    expect(event.system).toBe(COMPACTION_DIRECTIVE);
  });

  it("preserves existing event.system content and appends directive", () => {
    const preserver = createCompactionPreserver();
    const existingSystem = "You are a helpful assistant.";
    const event: SessionCompactingEvent = {
      sessionID: "ses_123",
      system: existingSystem,
    };

    preserver.onCompacting(event);

    expect(event.system).toBe(`${existingSystem}\n\n${COMPACTION_DIRECTIVE}`);
  });

  it("does not mutate event when disabled", () => {
    const preserver = createCompactionPreserver({ enabled: false });
    const event: SessionCompactingEvent = {
      sessionID: "ses_123",
      system: "Original system",
    };

    preserver.onCompacting(event);

    expect(event.system).toBe("Original system");
  });
});
