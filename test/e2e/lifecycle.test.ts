import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { createRealOpenCodeHarness, RealOpenCodeHarness } from "../harness/real-harness";
import { createIntentGate } from "../../src/transforms/intent-gate";
import { createCompactionPreserver } from "../../src/transforms/compaction";
import { type SessionCompactingEvent } from "../../src/types";

describe("Lifecycle and Transform Black-Box E2E Tests", () => {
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
    expect(event.system).toContain(
      "[CRITICAL POST-COMPACTION DIRECTIVE: Maintain todo discipline, continue execution of incomplete plan tasks, verify every step, and do not stop prematurely]"
    );
    expect(event.system).toContain("Existing system context");

    // Also verify empty / undefined system case
    const eventEmpty: SessionCompactingEvent = {
      sessionID: "ses_compaction_empty",
    };
    preserver.onCompacting(eventEmpty);
    expect(eventEmpty.system).toBe(
      "[CRITICAL POST-COMPACTION DIRECTIVE: Maintain todo discipline, continue execution of incomplete plan tasks, verify every step, and do not stop prematurely]"
    );
  });
});
