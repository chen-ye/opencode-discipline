import { describe, it, expect } from "bun:test";
import { createEscalationGuard, validateDecisionEndpoint } from "../../src/guards/escalation-guard.js";
import { GuardViolationError, type OpenChamberModelRef } from "../../src/types.js";

describe("Escalation Guard (`src/guards/escalation-guard.ts`)", () => {
  it("supports explicit escalate_to_stronger and return_to_executor round-trip preserving baseModel and variant", async () => {
    const switches: Array<{ sessionID: string; model: OpenChamberModelRef }> = [];
    const guard = createEscalationGuard({
      decisionStruggleEnabled: false,
      strongerModel: { providerID: "google", modelID: "gemini-4-carbon", variant: "high" },
      getSessionModel: async () => ({
        providerID: "google",
        modelID: "gemini-4-carbon",
        variant: "low",
      }),
      switchModel: async (input) => {
        switches.push(input);
      },
    });

    const escalate = guard.tools.find((t) => t.name === "escalate_to_stronger")!;
    const returnTool = guard.tools.find((t) => t.name === "return_to_executor")!;

    const upRes = (await escalate.execute(
      { reason: "Unknown concurrency deadlock in queue", failing_step: "3. Fix lock ordering" },
      { sessionID: "ses_exec_1", agent: "executor" }
    )) as { content: string };

    expect(upRes.content).toContain("[ESCALATED TO google/gemini-4-carbon#high]");
    expect(switches).toEqual([
      {
        sessionID: "ses_exec_1",
        model: { providerID: "google", modelID: "gemini-4-carbon", variant: "high" },
      },
    ]);
    expect(guard.getSessionState("ses_exec_1")?.phase).toBe("escalated");

    const downRes = (await returnTool.execute(
      { guidance: "Acquire locks in ascending ID order before awaiting flush." },
      { sessionID: "ses_exec_1", agent: "executor" }
    )) as { content: string };

    expect(downRes.content).toContain("[RETURNED TO google/gemini-4-carbon#low]");
    expect(switches[1]).toEqual({
      sessionID: "ses_exec_1",
      model: { providerID: "google", modelID: "gemini-4-carbon", variant: "low" },
    });
    expect(guard.getSessionState("ses_exec_1")?.phase).toBe("executing");
  });

  it("enforces fail-closed context hiding and execute-time role/enabled checks", async () => {
    const guard = createEscalationGuard({ decisionStruggleEnabled: false });
    expect([...guard.getHiddenToolNames({})]).toEqual(["escalate_to_stronger", "return_to_executor"]);
    expect([...guard.getHiddenToolNames({ agent: "orchestrator" })]).toEqual([
      "escalate_to_stronger",
      "return_to_executor",
    ]);
    expect([...guard.getHiddenToolNames({ agent: "executor", sessionID: "ses_new" })]).toEqual([
      "return_to_executor",
    ]);

    const escalate = guard.tools.find((t) => t.name === "escalate_to_stronger")!;
    const denied = (await escalate.execute(
      { reason: "test" },
      { sessionID: "ses_orch", agent: "orchestrator" }
    )) as { content: string };
    expect(denied.content).toContain("restricted to executor");

    const disabledGuard = createEscalationGuard({ enabled: false });
    expect([...disabledGuard.getHiddenToolNames({ agent: "executor" })]).toEqual([
      "escalate_to_stronger",
      "return_to_executor",
    ]);
    const disabledRes = (await disabledGuard.tools[0]!.execute(
      { reason: "test" },
      { sessionID: "ses_exec", agent: "executor" }
    )) as { content: string };
    expect(disabledRes.content).toContain("disabled");
  });

  it("ignores exit:0 stdout errors, ignores append_note/read_notes, detects output.exit != 0, and appends banner on Tool.Error", async () => {
    const switches: Array<{ sessionID: string; model: OpenChamberModelRef }> = [];
    const guard = createEscalationGuard({
      decisionStruggleEnabled: false,
      switchModel: async (input) => {
        switches.push(input);
      },
    });

    // exit: 0 shell command whose stdout mentions "Error:" / "Exit code: 1" is NOT a failure
    await guard.afterToolExecute({
      tool: "shell",
      sessionID: "ses_exit0",
      agent: "executor",
      status: "completed",
      args: { command: "bun test" },
      result: {
        output: { exit: 0, output: "Error: simulated test case\nExit code: 1" },
        content: [{ type: "text", text: "Error: simulated test case\nExit code: 1" }],
      },
    });
    await guard.afterToolExecute({
      tool: "shell",
      sessionID: "ses_exit0",
      agent: "executor",
      status: "completed",
      args: { command: "git diff" },
      result: {
        metadata: { exit: 0 },
        content: "Error: diff line",
      },
    });
    expect(switches).toHaveLength(0);
    expect(guard.getSessionState("ses_exit0")?.consecutiveFailures).toBe(0);

    // append_note / read_notes validation replies do not increment steps or consecutiveFailures
    await guard.afterToolExecute({
      tool: "append_note",
      sessionID: "ses_exit0",
      agent: "executor",
      args: {},
      result: "Error: content must be a non-empty string.",
    });
    await guard.afterToolExecute({
      tool: "read_notes",
      sessionID: "ses_exit0",
      agent: "executor",
      args: {},
      result: "Error: category invalid",
    });
    expect(guard.getSessionState("ses_exit0")?.stepsSinceDecisionCheck).toBe(2);
    expect(guard.getSessionState("ses_exit0")?.consecutiveFailures).toBe(0);

    // Non-zero shell output.exit (status === "completed") + real Tool.Error (result === undefined) triggers 2-strike banner on error.message
    await guard.afterToolExecute({
      tool: "shell",
      sessionID: "ses_tool_err",
      agent: "executor",
      status: "completed",
      args: { command: "bun test" },
      result: { output: { exit: 1 }, content: [{ type: "text", text: "1 test failed" }] },
    });
    const toolErr = { message: "Unable to edit src/a.ts: oldString not found" };
    await guard.afterToolExecute({
      tool: "edit",
      sessionID: "ses_tool_err",
      agent: "executor",
      status: "error",
      args: { path: "src/a.ts" },
      error: toolErr,
      result: undefined,
    });
    expect(switches).toHaveLength(1);
    expect(toolErr.message).toContain("[ESCALATED TO google/gemini-4-carbon#high]");
  });

  it("triggers 2-strike auto-escalation across interleaved reads and ignores non-executor agents", async () => {
    const switches: Array<{ sessionID: string; model: OpenChamberModelRef }> = [];
    const guard = createEscalationGuard({
      decisionStruggleEnabled: false,
      switchModel: async (input) => {
        switches.push(input);
      },
    });

    const orchFail1 = {
      tool: "shell",
      sessionID: "ses_orch",
      agent: "orchestrator",
      status: "error",
      args: { command: "bun test" },
      result: "Exit code: 1",
    };
    await guard.afterToolExecute(orchFail1);
    await guard.afterToolExecute({ ...orchFail1 });
    expect(switches).toHaveLength(0);

    await guard.afterToolExecute({
      tool: "shell",
      sessionID: "ses_exec_2",
      agent: "executor",
      args: { command: "bun test" },
      result: { exitCode: 1, content: "Test failed" },
    });
    await guard.afterToolExecute({
      tool: "read",
      sessionID: "ses_exec_2",
      agent: "executor",
      args: { path: "src/index.ts" },
      result: "Read file src/index.ts",
    });

    const fail2 = {
      tool: "shell",
      sessionID: "ses_exec_2",
      agent: "executor",
      status: "error",
      args: { command: "bun test" },
      result: "Command failed with exit code: 1",
    };
    await guard.afterToolExecute(fail2);
    expect(switches).toEqual([
      {
        sessionID: "ses_exec_2",
        model: { providerID: "google", modelID: "gemini-4-carbon", variant: "high" },
      },
    ]);
    expect(String(fail2.result)).toContain("[ESCALATED TO google/gemini-4-carbon#high]");
  });

  it("blocks mutating retries when switchModel is unavailable and clears block only on architect or escalate_to_stronger", async () => {
    const guard = createEscalationGuard({
      decisionStruggleEnabled: false,
    });

    const failure = {
      tool: "shell",
      sessionID: "ses_exec_block",
      agent: "executor",
      status: "error",
      args: { command: "bun test" },
      result: "Exit code: 1",
    };
    await guard.afterToolExecute({ ...failure });
    await guard.afterToolExecute(failure);

    expect(String(failure.result)).toContain("[ESCALATION REQUIRED -> google/gemini-4-carbon#high]");

    // Non-architect subagent (explore) does NOT clear the escalation block
    guard.beforeToolExecute({
      tool: "subagent",
      sessionID: "ses_exec_block",
      agent: "executor",
      args: { agent: "explore" },
    });
    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        sessionID: "ses_exec_block",
        agent: "executor",
      })
    ).toThrow(GuardViolationError);

    // Architect consultation clears the block
    guard.beforeToolExecute({
      tool: "subagent",
      sessionID: "ses_exec_block",
      agent: "executor",
      args: { agent: "architect" },
    });
    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        sessionID: "ses_exec_block",
        agent: "executor",
      })
    ).not.toThrow();
  });

  it("validates loopback decisionEndpoint, evaluates thrashing via gemini-decision-1, and circuit-breaks after consecutive probe errors", async () => {
    expect(validateDecisionEndpoint("https://evil.example.com/v1beta/decisions")).toBeNull();
    expect(validateDecisionEndpoint("file:///etc/passwd")).toBeNull();
    expect(validateDecisionEndpoint("http://127.0.0.1:4006/v1beta/decisions")).toBe(
      "http://127.0.0.1:4006/v1beta/decisions"
    );

    const receivedPayloads: Array<{ model?: string; input?: string }> = [];
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const body = (await req.json()) as { model?: string; input?: string };
        receivedPayloads.push(body);
        return Response.json({
          model: "gemini-decision-1",
          answers: {
            struggling: { noul: 0.89, confidence: 0.89 },
          },
          usage: { total_input_tokens: 120, total_output_tokens: 0 },
        });
      },
    });

    try {
      const switches: Array<{ sessionID: string; model: OpenChamberModelRef }> = [];
      const guard = createEscalationGuard({
        decisionStruggleEnabled: true,
        decisionEndpoint: `http://127.0.0.1:${server.port}/v1beta/decisions`,
        decisionMinSteps: 3,
        decisionThreshold: 0.78,
        switchModel: async (input) => {
          switches.push(input);
        },
      });

      for (let i = 1; i <= 3; i++) {
        const event = {
          tool: "edit",
          sessionID: "ses_thrash",
          agent: "executor",
          args: { path: "src/app.ts" },
          result: `Edited src/app.ts (attempt ${i})`,
        };
        await guard.afterToolExecute(event);
        if (i === 3) {
          expect(String(event.result)).toContain("[ESCALATED TO google/gemini-4-carbon#high]");
          expect(String(event.result)).toContain("Decision-1 detected execution thrashing");
        }
      }

      expect(receivedPayloads).toHaveLength(1);
      expect(receivedPayloads[0]?.model).toBe("gemini-decision-1");
      expect(switches).toEqual([
        {
          sessionID: "ses_thrash",
          model: { providerID: "google", modelID: "gemini-4-carbon", variant: "high" },
        },
      ]);
    } finally {
      server.stop(true);
    }

    // Circuit breaker: after 2 consecutive offline probe failures, stop probing
    let fetchAttempts = 0;
    const offlineGuard = createEscalationGuard({
      decisionStruggleEnabled: true,
      decisionEndpoint: "http://127.0.0.1:4006/v1beta/decisions",
      decisionMinSteps: 1,
      fetchFn: (async () => {
        fetchAttempts += 1;
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    for (let i = 0; i < 4; i++) {
      await offlineGuard.afterToolExecute({
        tool: "edit",
        sessionID: "ses_offline",
        agent: "executor",
        args: { path: "src/app.ts" },
        result: "Edited src/app.ts",
      });
    }
    expect(fetchAttempts).toBe(2);
  });
});
