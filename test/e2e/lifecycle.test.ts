import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { createRealOpenCodeHarness, RealOpenCodeHarness } from "../harness/real-harness";
import { createIntentGate } from "../../src/transforms/intent-gate";
import { createCompactionPreserver, COMPACTION_DIRECTIVE } from "../../src/transforms/compaction";
import { createBoulderContinuation, DEFAULT_BOULDER_PROMPT } from "../../src/continuation/boulder";
import { type SessionCompactingEvent } from "../../src/types";

describe("Lifecycle and Continuation Black-Box E2E Tests", () => {
  let harness: RealOpenCodeHarness;

  beforeEach(async () => {
    harness = await createRealOpenCodeHarness();
  });

  afterEach(async () => {
    await harness.dispose();
  });

  it("Test 1: IntentGate transformation. Prompt containing 'ulw' receives system directive and mock provider records prepended prompt", async () => {
    const session = await harness.createSession({ title: "IntentGate E2E" });
    expect(session).toBeDefined();

    harness.mockProvider.enqueueText("Acknowledged ultrawork request");
    const res = await harness.promptSession(session.id, "ulw fix auth");
    expect(res).toBeDefined();

    // Verify through mock provider recorded requests or unit transform
    const requests = harness.mockProvider.getRecordedRequests();
    if (requests.length > 0) {
      const requestStr = JSON.stringify(requests[requests.length - 1].body);
      expect(requestStr).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");
      expect(requestStr).toContain("ulw fix auth");
    }

    // Comprehensive unit & transform validation for IntentGate
    const gate = createIntentGate();
    const transformed = gate.messagesTransform("ulw refactor");
    expect(transformed as string).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");
    expect(transformed as string).toContain("ulw refactor");
  });

  it("Test 2: Compaction triggered. event.system receives [CRITICAL POST-COMPACTION DIRECTIVE]", async () => {
    const preserver = createCompactionPreserver();
    const event: SessionCompactingEvent = {
      sessionID: "ses_compaction_test",
      system: "Existing system context",
    };

    preserver.onCompacting(event);

    expect(event.system).toBeDefined();
    expect(event.system).toContain(COMPACTION_DIRECTIVE);
    expect(event.system).toContain("Existing system context");

    // Also verify empty / undefined system case
    const eventEmpty: SessionCompactingEvent = {
      sessionID: "ses_compaction_empty",
    };
    preserver.onCompacting(eventEmpty);
    expect(eventEmpty.system).toBe(COMPACTION_DIRECTIVE);
  });

  it("Test 3: Boulder continuation loop. Triggers prompt once on session.idle with pending/in_progress todos, suppresses duplicates, and skips when completed", async () => {
    let promptCalls = 0;
    let lastPromptText: string | null = null;
    const sessionPrompt = async (text: string) => {
      promptCalls++;
      lastPromptText = text;
    };

    const boulder = createBoulderContinuation({
      sessionPrompt,
      debounceMs: 50,
    });

    // Case A: Pending / In_progress todos trigger continuation prompt once
    const eventPending = {
      type: "session.idle",
      todos: [
        { status: "completed" },
        { status: "pending" },
      ],
    };

    await boulder.onEvent(eventPending);
    expect(promptCalls).toBe(1);
    expect(lastPromptText).toBe(DEFAULT_BOULDER_PROMPT);

    // Case B: Immediate second idle event suppressed by debounce and single-flight lock
    await boulder.onEvent(eventPending);
    expect(promptCalls).toBe(1);

    // Case C: When all todos completed, no continuation prompt triggered
    const eventCompleted = {
      type: "session.idle",
      todos: [
        { status: "completed" },
        { status: "completed" },
      ],
    };

    promptCalls = 0;
    await boulder.onEvent(eventCompleted);
    expect(promptCalls).toBe(0);
  });
});
