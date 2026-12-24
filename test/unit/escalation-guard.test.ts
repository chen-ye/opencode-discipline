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

  it("ignores exit:0 stdout errors, ignores openchamber_knowledge/openchamber_memory, detects output.exit != 0, and appends banner on Tool.Error", async () => {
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

    // openchamber_knowledge / openchamber_memory validation replies do not increment steps or consecutiveFailures
    await guard.afterToolExecute({
      tool: "openchamber_knowledge",
      sessionID: "ses_exit0",
      agent: "executor",
      args: {},
      result: "Error: content must be a non-empty string.",
    });
    await guard.afterToolExecute({
      tool: "openchamber_memory",
      sessionID: "ses_exit0",
      agent: "executor",
      args: {},
      result: "Error: query invalid",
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

  it("validates loopback decisionEndpoint, evaluates thrashing via gemini-decision-2, and circuit-breaks after consecutive probe errors", async () => {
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
          model: "gemini-decision-2",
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
          expect(String(event.result)).toContain("Decision-2 detected execution thrashing");
        }
      }

      expect(receivedPayloads).toHaveLength(1);
      expect(receivedPayloads[0]?.model).toBe("gemini-decision-2");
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

  it("hides and denies escalation tools for Squad workers, caches resolved results, and retries after transient lookup failures", async () => {
    let squadLookups = 0;
    let flakyShouldThrow = true;
    let flakyLookups = 0;
    const guard = createEscalationGuard({
      decisionStruggleEnabled: false,
      isSquadWorker: async (sessionID) => {
        if (sessionID === "ses_squad") {
          squadLookups += 1;
          return true;
        }
        if (sessionID === "ses_flaky") {
          flakyLookups += 1;
          if (flakyShouldThrow) {
            throw new Error("transient session.get error");
          }
          return true;
        }
        return false;
      },
    });

    // Unresolved async lookup fails closed (hides both tools) until resolved
    expect([...guard.getHiddenToolNames({ agent: "executor", sessionID: "ses_squad" })]).toEqual([
      "escalate_to_stronger",
      "return_to_executor",
    ]);

    const escalate = guard.tools.find((t) => t.name === "escalate_to_stronger")!;
    const returnTool = guard.tools.find((t) => t.name === "return_to_executor")!;

    const deniedEscalate = (await escalate.execute(
      { reason: "stuck" },
      { sessionID: "ses_squad", agent: "executor" }
    )) as { content: string };
    expect(deniedEscalate.content).toContain("openchamber_report");
    expect(deniedEscalate.content).toContain("Squad worker");

    const deniedReturn = (await returnTool.execute(
      { guidance: "done" },
      { sessionID: "ses_squad", agent: "executor" }
    )) as { content: string };
    expect(deniedReturn.content).toContain("openchamber_report");
    expect(deniedReturn.content).toContain("Squad worker");

    // Still hidden after resolution, and lookup result was cached (1 call total)
    expect([...guard.getHiddenToolNames({ agent: "executor", sessionID: "ses_squad" })]).toEqual([
      "escalate_to_stronger",
      "return_to_executor",
    ]);
    expect([...guard.getHiddenToolNames({ agent: "general", sessionID: "ses_squad" })]).toEqual([
      "escalate_to_stronger",
      "return_to_executor",
    ]);
    expect(squadLookups).toBe(1);

    // Transient error treats call as false without permanently caching failure
    const failEvent1 = {
      tool: "shell",
      sessionID: "ses_flaky",
      agent: "executor",
      status: "error",
      args: { command: "bun test" },
      result: "Exit code: 1",
    };
    await guard.afterToolExecute(failEvent1);
    expect(flakyLookups).toBe(1);

    // Subsequent call retries lookup and now recognizes Squad worker, caching true
    flakyShouldThrow = false;
    const failEvent2 = {
      tool: "shell",
      sessionID: "ses_flaky",
      agent: "executor",
      status: "error",
      args: { command: "bun test" },
      result: "Exit code: 1",
    };
    await guard.afterToolExecute(failEvent2);
    expect(flakyLookups).toBe(2);
    expect(failEvent2.result).toContain("[ESCALATION NUDGE]");
    expect(guard.getSessionState("ses_flaky")?.blockUntilEscalated).toBe(false);

    // Cached now — no further lookup
    await guard.afterToolExecute({
      tool: "edit",
      sessionID: "ses_flaky",
      agent: "executor",
      args: { path: "src/a.ts" },
      result: "Edited src/a.ts",
    });
    expect(flakyLookups).toBe(2);
  });

  it("nudges Squad workers non-blockingly on 2-strike failures without switchModel, blocking, duplication, or spam", async () => {
    const switches: Array<{ sessionID: string; model: OpenChamberModelRef }> = [];
    const guard = createEscalationGuard({
      decisionStruggleEnabled: false,
      isSquadWorker: (sessionID) => sessionID === "ses_squad_2strike",
      switchModel: async (input) => {
        switches.push(input);
      },
    });

    await guard.afterToolExecute({
      tool: "shell",
      sessionID: "ses_squad_2strike",
      agent: "general",
      status: "error",
      args: { command: "bun test" },
      result: { output: { exit: 1 }, content: [{ type: "text", text: "1 fail" }] },
    });

    const fail2 = {
      tool: "shell",
      sessionID: "ses_squad_2strike",
      agent: "general",
      status: "completed",
      args: { command: "bun test" },
      result: { output: { exit: 1 }, content: [{ type: "text", text: "still failing" }] },
    };
    await guard.afterToolExecute(fail2);

    expect(switches).toHaveLength(0);
    expect(guard.getSessionState("ses_squad_2strike")?.blockUntilEscalated).toBe(false);
    expect(guard.getSessionState("ses_squad_2strike")?.phase).toBe("executing");
    expect(guard.getSessionState("ses_squad_2strike")?.consecutiveFailures).toBe(0);

    const textParts = fail2.result.content.map((p) => p.text).join("\n");
    expect(textParts).toContain("[ESCALATION NUDGE]");
    expect(textParts).toContain('openchamber_report({ state: "needs-decision", summary: "...", question: "..." })');
    expect(textParts).toContain('state: "failed", summary: "..."');

    // Mutating actions remain unblocked
    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        sessionID: "ses_squad_2strike",
        agent: "executor",
      })
    ).not.toThrow();

    // Immediately subsequent non-triggering step (even a single failure) does not spam
    const nextStep = {
      tool: "shell",
      sessionID: "ses_squad_2strike",
      agent: "general",
      status: "error",
      args: { command: "bun test" },
      result: "Exit code: 1",
    };
    await guard.afterToolExecute(nextStep);
    expect(nextStep.result).not.toContain("[ESCALATION NUDGE]");

    // Triggering on the exact same result object does not duplicate the nudge
    await guard.afterToolExecute(fail2);
    const nudgeMatches = fail2.result.content
      .map((p) => p.text)
      .join("\n")
      .match(/\[ESCALATION NUDGE\]/g);
    expect(nudgeMatches).toHaveLength(1);
  });

  it("nudges Squad workers non-blockingly on gemini-decision-2 struggle detection without switchModel or spam", async () => {
    const switches: Array<{ sessionID: string; model: OpenChamberModelRef }> = [];
    let probeCalls = 0;
    const guard = createEscalationGuard({
      decisionStruggleEnabled: true,
      decisionEndpoint: "http://127.0.0.1:4006/v1beta/decisions",
      decisionMinSteps: 3,
      decisionThreshold: 0.78,
      isSquadWorker: () => true,
      switchModel: async (input) => {
        switches.push(input);
      },
      fetchFn: (async () => {
        probeCalls += 1;
        return Response.json({
          model: "gemini-decision-2",
          answers: { struggling: { noul: 0.91 } },
        });
      }) as unknown as typeof fetch,
    });

    for (let i = 1; i <= 3; i++) {
      const event = {
        tool: "edit",
        sessionID: "ses_squad_probe",
        agent: "executor",
        args: { path: "src/app.ts" },
        result: `Edited src/app.ts (attempt ${i})`,
      };
      await guard.afterToolExecute(event);
      if (i < 3) {
        expect(event.result).not.toContain("[ESCALATION NUDGE]");
      } else {
        expect(event.result).toContain("[ESCALATION NUDGE]");
        expect(event.result).toContain("Decision-2 detected execution thrashing");
        expect(event.result).toContain("openchamber_report");
      }
    }

    expect(probeCalls).toBe(1);
    expect(switches).toHaveLength(0);
    expect(guard.getSessionState("ses_squad_probe")?.blockUntilEscalated).toBe(false);
    expect(guard.getSessionState("ses_squad_probe")?.stepsSinceDecisionCheck).toBe(0);

    // Next step does not re-probe or spam nudge
    const step4 = {
      tool: "edit",
      sessionID: "ses_squad_probe",
      agent: "executor",
      args: { path: "src/app.ts" },
      result: "Edited src/app.ts (attempt 4)",
    };
    await guard.afterToolExecute(step4);
    expect(probeCalls).toBe(1);
    expect(step4.result).not.toContain("[ESCALATION NUDGE]");
  });

  it("treats strictly read-only openchamber actions as read-only while counting mutating actions", async () => {
    const guard = createEscalationGuard({
      decisionStruggleEnabled: false,
      isSquadWorker: () => true,
    });

    // Seed 1 failure so we can verify read-only openchamber calls do not reset or trigger failures
    await guard.afterToolExecute({
      tool: "shell",
      sessionID: "ses_oc_ro",
      agent: "executor",
      status: "error",
      args: { command: "bun test" },
      result: "Exit code: 1",
    });
    expect(guard.getSessionState("ses_oc_ro")?.stepsSinceDecisionCheck).toBe(1);
    expect(guard.getSessionState("ses_oc_ro")?.consecutiveFailures).toBe(1);

    const readOnlyCalls: Array<Record<string, unknown>> = [
      { action: "squad.status" },
      { action: "squad.result" },
      { action: "squad.messages" },
      { action: "session.list" },
      { action: "session.status" },
      { action: "session.messages" },
      { action: "projects.list" },
      { action: "models.list" },
      { action: "models.search" },
      { action: "machines.list" },
      { action: "wait.list" },
      { action: "watch.list" },
      { action: "watch.read" },
      { action: "folder.list" },
      { action: "squad.knowledge", squad: { id: "sq_1" } },
      { action: "squad.knowledge", parameters: { squadId: "pool_1" } },
      { action: "squad.knowledge", parameters: { squadId: "pool_1", squad: { knowledge: [] } } },
      { action: "squad.knowledge" },
    ];
    for (const args of readOnlyCalls) {
      const event = {
        tool: "openchamber",
        sessionID: "ses_oc_ro",
        agent: "executor",
        status: "error",
        args,
        result: "Error: simulated read-only lookup error",
      };
      await guard.afterToolExecute(event);
      expect(event.result).not.toContain("[ESCALATION NUDGE]");
    }
    expect(guard.getSessionState("ses_oc_ro")?.stepsSinceDecisionCheck).toBe(1);
    expect(guard.getSessionState("ses_oc_ro")?.consecutiveFailures).toBe(1);

    // Mutating squad.knowledge (nested args.parameters with non-empty knowledge array) IS counted and triggers the 2nd failure nudge
    const mutatingKnowledge = {
      tool: "openchamber",
      sessionID: "ses_oc_ro",
      agent: "executor",
      status: "error",
      args: { action: "squad.knowledge", parameters: { squadId: "pool_1", squad: { knowledge: ["fact"] } } },
      result: "Error: failed to update knowledge",
    };
    await guard.afterToolExecute(mutatingKnowledge);
    expect(mutatingKnowledge.result).toContain("[ESCALATION NUDGE]");
    expect(mutatingKnowledge.result).toContain("summary:");

    // Mutating squad.send increments stepsSinceDecisionCheck
    await guard.afterToolExecute({
      tool: "openchamber",
      sessionID: "ses_oc_ro",
      agent: "executor",
      status: "completed",
      args: { action: "squad.send" },
      result: "ok",
    });
    expect(guard.getSessionState("ses_oc_ro")?.stepsSinceDecisionCheck).toBe(1);
  });

  it("exposes resolveSquadWorker that deduplicates concurrent calls, retries on rejection, and warms getHiddenToolNames cache", async () => {
    const calls = new Map<string, number>();
    let releaseExec: ((value: boolean) => void) | undefined;
    let shouldReject = true;
    const guard = createEscalationGuard({
      decisionStruggleEnabled: false,
      isSquadWorker: (sessionID) => {
        calls.set(sessionID, (calls.get(sessionID) ?? 0) + 1);
        if (sessionID === "ses_dedup") {
          return new Promise<boolean>((resolve) => {
            releaseExec = resolve;
          });
        }
        if (sessionID === "ses_retry") {
          if (shouldReject) {
            return Promise.reject(new Error("temporary failure"));
          }
          return Promise.resolve(false);
        }
        return Promise.resolve(false);
      },
    });

    // Deduplicates concurrent calls while in-flight
    const p1 = guard.resolveSquadWorker("ses_dedup");
    const p2 = guard.resolveSquadWorker("ses_dedup");
    expect(calls.get("ses_dedup")).toBe(1);
    releaseExec!(false);
    expect(await Promise.all([p1, p2])).toEqual([false, false]);
    expect(calls.get("ses_dedup")).toBe(1);

    // Cache is warm: getHiddenToolNames returns executor visibility synchronously without flicker
    expect([...guard.getHiddenToolNames({ agent: "executor", sessionID: "ses_dedup" })]).toEqual([
      "return_to_executor",
    ]);
    expect(calls.get("ses_dedup")).toBe(1);

    // Rejection returns false without caching, so subsequent call retries and caches resolved value
    expect(await guard.resolveSquadWorker("ses_retry")).toBe(false);
    expect(calls.get("ses_retry")).toBe(1);
    shouldReject = false;
    expect(await guard.resolveSquadWorker("ses_retry")).toBe(false);
    expect(calls.get("ses_retry")).toBe(2);
    expect(await guard.resolveSquadWorker("ses_retry")).toBe(false);
    expect(calls.get("ses_retry")).toBe(2);
    expect([...guard.getHiddenToolNames({ agent: "executor", sessionID: "ses_retry" })]).toEqual([
      "return_to_executor",
    ]);
  });
});
