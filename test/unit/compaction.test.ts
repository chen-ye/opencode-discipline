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
    preserver.onCompacting(strEvent, "[ACTIVE PROJECT NOTES — Use read_notes for full details]\n- [learning] Wave 1 note");
    preserver.onCompacting(strEvent, "[ACTIVE PROJECT NOTES — Use read_notes for full details]\n- [learning] Wave 2 updated note");
    expect(strEvent.system).toBe(
      "Existing system\n\n[CRITICAL POST-COMPACTION DIRECTIVE: Maintain todo discipline, continue execution of incomplete plan tasks, verify every step, and do not stop prematurely]\n\n[ACTIVE PROJECT NOTES — Use read_notes for full details]\n- [learning] Wave 2 updated note"
    );
  });

  it("does not mutate event when disabled vs when enabled on empty system and refreshes active notes", () => {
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
    enabledPreserver.onCompacting(emptyEvent, "[ACTIVE PROJECT NOTES]\n- [learning] Use Bun.serve in tests");
    expect(emptyEvent.system).toContain("[CRITICAL POST-COMPACTION DIRECTIVE:");
    expect(emptyEvent.system).toContain("[ACTIVE PROJECT NOTES]");

    const arrayEvent: SessionCompactingEvent = {
      sessionID: "ses_arr_notes",
      system: [{ type: "text", text: "Base" }],
    };
    enabledPreserver.onCompacting(arrayEvent, "[ACTIVE PROJECT NOTES]\n- [decision] First");
    enabledPreserver.onCompacting(arrayEvent, "[ACTIVE PROJECT NOTES]\n- [decision] Refreshed");
    expect((arrayEvent.system as Array<{ text?: string }>).length).toBe(3);
    expect((arrayEvent.system as Array<{ text?: string }>)[2]?.text).toBe(
      "[ACTIVE PROJECT NOTES]\n- [decision] Refreshed"
    );
  });
});
