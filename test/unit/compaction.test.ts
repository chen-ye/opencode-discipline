import { describe, it, expect } from "bun:test";
import { createCompactionPreserver } from "../../src/transforms/compaction.js";
import { type SessionCompactingEvent } from "../../src/types.js";

describe("compaction preserver transform", () => {
  it("appends post-compaction directive to v2 system arrays idempotently and supports string system prompts", () => {
    const preserver = createCompactionPreserver();

    const v2Event: SessionCompactingEvent = {
      sessionID: "ses_v2",
      system: [{ type: "text", text: "Base system prompt" }],
    };
    preserver.onCompacting(v2Event);
    expect(v2Event.system).toEqual([
      { type: "text", text: "Base system prompt" },
      {
        type: "text",
        text: "[CRITICAL POST-COMPACTION DIRECTIVE: Maintain todo discipline, continue execution of incomplete plan tasks, verify every step, and do not stop prematurely]",
      },
    ]);

    // Second call is idempotent
    preserver.onCompacting(v2Event);
    expect((v2Event.system as Array<unknown>).length).toBe(2);

    const strEvent: SessionCompactingEvent = {
      sessionID: "ses_str",
      system: "Existing system",
    };
    preserver.onCompacting(strEvent);
    expect(strEvent.system).toBe(
      "Existing system\n\n[CRITICAL POST-COMPACTION DIRECTIVE: Maintain todo discipline, continue execution of incomplete plan tasks, verify every step, and do not stop prematurely]"
    );
  });

  it("does not mutate event when disabled vs when enabled on empty system", () => {
    const disabledPreserver = createCompactionPreserver({ enabled: false });
    const disabledEvent: SessionCompactingEvent = {
      sessionID: "ses_disabled",
      system: "Original system",
    };
    disabledPreserver.onCompacting(disabledEvent);
    expect(disabledEvent.system).toBe("Original system");

    const enabledPreserver = createCompactionPreserver({ enabled: true });
    const emptyEvent: SessionCompactingEvent = {
      sessionID: "ses_empty",
    };
    enabledPreserver.onCompacting(emptyEvent);
    expect(emptyEvent.system).toContain("[CRITICAL POST-COMPACTION DIRECTIVE:");
  });
});
