import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  plugin,
  setup,
  type FileReadSnapshot,
} from "../../src/index.js";
import { GuardViolationError } from "../../src/types.js";

const READ_STATS_KEY = Symbol.for("opencode-discipline.readStats");

describe("Pure OpenCode v2 Plugin Entrypoint (`src/index.ts`)", () => {
  let tmpDataDir: string;
  let tmpWorkspaceDir: string;
  const createdReadKeys: string[] = [];

  beforeEach(() => {
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "oc-index-test-"));
    tmpWorkspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "oc-index-ws-"));
    fs.writeFileSync(
      path.join(tmpDataDir, "routing.json"),
      JSON.stringify({
        enabled: true,
        fallback: {
          model: { providerID: "openai", modelID: "gpt-4o-mini" },
          variant: "low",
        },
        categories: {
          implement: {
            model: { providerID: "openai", modelID: "gpt-4o" },
            variant: "high",
            agent: "general",
          },
          "custom-lane": {
            builtin: false,
            name: "Custom Lane",
            description: "Specialized verification lane.",
            model: { providerID: "openai", modelID: "gpt-4o-mini" },
            variant: "medium",
          },
        },
      }),
      "utf8"
    );
  });

  afterEach(() => {
    const globalSymbols = globalThis as unknown as Record<
      symbol,
      Map<string, FileReadSnapshot> | undefined
    >;
    const readStats = globalSymbols[READ_STATS_KEY];
    if (readStats instanceof Map) {
      for (const key of createdReadKeys) {
        readStats.delete(key);
      }
    }
    createdReadKeys.length = 0;
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
    fs.rmSync(tmpWorkspaceDir, { recursive: true, force: true });
  });

  it("augments native subagent (preserving host header and Available subagents), refreshes categories in context hook, and appends interactive warnings in execute.after", async () => {
    expect(plugin.id).toBe("opencode-discipline");
    expect("server" in (plugin as Record<string, unknown>)).toBe(false);

    const addedTools: unknown[] = [];
    const updatedTools: Record<string, { description: string; input?: unknown }> = {};
    const sessionHooks: Record<string, (event: Record<string, unknown>) => Promise<void>> = {};
    let beforeHookFn: ((event: Record<string, unknown>) => Promise<void>) | undefined;
    let afterHookFn: ((event: Record<string, unknown>) => Promise<void>) | undefined;

    const subagentDraft = {
      description: "original subagent description\n\nAvailable subagents:\n- explore: Fast search",
      input: {
        type: "object",
        properties: {
          agent: { type: "string", description: "Target agent." },
          description: { type: "string", description: "Short label." },
          prompt: { type: "string", description: "Task body." },
          sessionID: { type: "string" },
        },
        required: ["agent", "description", "prompt"],
      },
    };

    await setup(
      {
        directory: tmpWorkspaceDir,
        session: {
          hook: async (name: string, fn: (event: Record<string, unknown>) => Promise<void>) => {
            sessionHooks[name] = fn;
          },
          get: async ({ sessionID }: { sessionID: string }) =>
            sessionID === "ses_existing_architect" ? { id: sessionID, agent: "architect" } : undefined,
        },
        tool: {
          transform: async (cb: (editor: {
            add: (tool: unknown) => void;
            update: (id: string, fn: (draft: { description: string; input?: unknown }) => void) => void;
            get: (id: string) => { description: string; input?: unknown } | undefined;
          }) => void) => {
            cb({
              add: (t) => addedTools.push(t),
              update: (id, fn) => {
                if (id === "subagent") {
                  fn(subagentDraft);
                  updatedTools[id] = subagentDraft;
                }
              },
              get: (id) => (id === "subagent" ? subagentDraft : undefined),
            });
          },
          hook: async (
            name: "execute.before" | "execute.after",
            fn: (event: Record<string, unknown>) => Promise<void>
          ) => {
            if (name === "execute.before") beforeHookFn = fn;
            if (name === "execute.after") afterHookFn = fn;
          },
        },
      } as unknown as Parameters<typeof setup>[0],
      { openchamberDataDir: tmpDataDir }
    );

    // Paired absence + presence check: only escalation tools registered, native subagent augmented while keeping host header & Available subagents
    expect(addedTools.map((t) => (t as { name?: string }).name)).toEqual([
      "escalate_to_stronger",
      "return_to_executor",
    ]);
    expect(sessionHooks["compaction"]).toBeUndefined();
    expect(updatedTools.subagent?.description).toContain("original subagent description");
    expect(updatedTools.subagent?.description).toContain(
      "- custom-lane (Custom Lane): Specialized verification lane."
    );
    expect(updatedTools.subagent?.description).toContain(
      "Available subagents:\n- explore: Fast search"
    );
    const transformedSchema = updatedTools.subagent?.input as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    expect("category" in (transformedSchema.properties || {})).toBe(true);
    expect("skills" in (transformedSchema.properties || {})).toBe(true);
    expect("background" in (transformedSchema.properties || {})).toBe(false);
    expect("wait_ms_before_async" in (transformedSchema.properties || {})).toBe(false);
    expect(transformedSchema.required).toEqual(["description", "prompt"]);

    // Context hook refreshes routing categories while preserving host header and trailing Available subagents
    fs.writeFileSync(
      path.join(tmpDataDir, "routing.json"),
      JSON.stringify({
        enabled: true,
        categories: {
          "live-added": {
            name: "Live Added",
            description: "Added without server restart.",
          },
        },
      }),
      "utf8"
    );
    const contextEvent = {
      messages: ["ulw check routes"],
      tools: {
        subagent: {
          description: `${updatedTools.subagent!.description}`,
        },
      },
    };
    await sessionHooks["context"]!(contextEvent);
    expect(contextEvent.tools.subagent.description).toContain("original subagent description");
    expect(contextEvent.tools.subagent.description).not.toContain("custom-lane");
    expect(contextEvent.tools.subagent.description).toContain(
      "- live-added (Live Added): Added without server restart."
    );
    expect(contextEvent.tools.subagent.description).toContain(
      "Available subagents:\n- explore: Fast search"
    );
    // Removed intentGate no longer mutates messages
    expect(contextEvent.messages[0]).toBe("ulw check routes");

    // Reset routing.json for execute.before assertions
    fs.writeFileSync(
      path.join(tmpDataDir, "routing.json"),
      JSON.stringify({
        enabled: true,
        categories: {
          implement: {
            model: { providerID: "openai", modelID: "gpt-4o" },
            variant: "high",
            agent: "general",
          },
        },
      }),
      "utf8"
    );

    // execute.before enriches subagent call without injecting background and strips category/skills
    const subagentEvent = {
      tool: "subagent",
      sessionID: "ses_parent",
      input: {
        category: "implement",
        description: "Implement auth middleware",
        prompt: "Add token validation.",
      } as Record<string, unknown>,
    };
    await beforeHookFn!(subagentEvent);
    expect(subagentEvent.input.agent).toBe("general");
    expect(subagentEvent.input.model).toBe("openai/gpt-4o#high");
    expect("background" in subagentEvent.input).toBe(false);
    expect("category" in subagentEvent.input).toBe(false);
    expect(subagentEvent.input.prompt).toContain("[SUBAGENT CONTRACT]");
    expect(subagentEvent.input.prompt).not.toContain("[SUBAGENT NOTEPAD DIRECTIVE]");
    expect(subagentEvent.input.prompt).toContain('<Category_Context name="implement" label="Implement">');

    // execute.before on sessionID resume without agent resolves the child session's existing agent
    const resumeArchitectEvent = {
      tool: "subagent",
      sessionID: "ses_parent",
      input: {
        sessionID: "ses_existing_architect",
        description: "Follow up",
        prompt: "Check line 42 as well.",
      } as Record<string, unknown>,
    };
    await beforeHookFn!(resumeArchitectEvent);
    expect(resumeArchitectEvent.input.agent).toBe("architect");
    expect(resumeArchitectEvent.input.prompt).toBe("Check line 42 as well.");

    const resumeUnknownEvent = {
      tool: "subagent",
      sessionID: "ses_parent",
      input: {
        sessionID: "ses_unknown_child",
        description: "Follow up",
        prompt: "Continue.",
      } as Record<string, unknown>,
    };
    await beforeHookFn!(resumeUnknownEvent);
    expect(resumeUnknownEvent.input.agent).toBe("general");

    // execute.after: interactive prompt detection on shell tool
    const shellAfterEvent = {
      tool: "shell",
      sessionID: "ses_parent",
      result: {
        content: [{ type: "text", text: "Overwrite config? [y/N] " }],
      },
    };
    await afterHookFn!(shellAfterEvent);
    expect(shellAfterEvent.result.content).toHaveLength(2);
    expect(shellAfterEvent.result.content[0]!.text).toBe("Overwrite config? [y/N] ");
    expect(shellAfterEvent.result.content[1]!.text).toContain(
      "[Interactive Stdin Prompt Detected: Command output ended with an interactive prompt. Re-run with non-interactive flags (e.g., --yes).]"
    );

    // Context hook fails closed on escalation tools when agent is omitted or non-executor, and swaps by phase for executor
    const orchContextTools: Record<string, unknown> = {
      subagent: { description: "original" },
      escalate_to_stronger: {},
      return_to_executor: {},
    };
    await sessionHooks["context"]!({ messages: [], tools: orchContextTools });
    expect("escalate_to_stronger" in orchContextTools).toBe(false);
    expect("return_to_executor" in orchContextTools).toBe(false);

    const execContextTools: Array<{ name: string; description?: string }> = [
      { name: "subagent", description: "original" },
      { name: "escalate_to_stronger" },
      { name: "return_to_executor" },
    ];
    await sessionHooks["context"]!({
      sessionID: "ses_exec_ctx",
      agent: "executor",
      messages: [],
      tools: execContextTools,
    });
    expect(execContextTools.map((t) => t.name)).toEqual(["subagent", "escalate_to_stronger"]);
  });

  it("tracks readStats as a Map<string, FileReadSnapshot> and rejects stale writes across execute.before / execute.after", async () => {
    let beforeHookFn: ((event: Record<string, unknown>) => Promise<void>) | undefined;
    let afterHookFn: ((event: Record<string, unknown>) => Promise<void>) | undefined;

    await setup(
      {
        directory: tmpWorkspaceDir,
        tool: {
          hook: async (
            name: "execute.before" | "execute.after",
            fn: (event: Record<string, unknown>) => Promise<void>
          ) => {
            if (name === "execute.before") beforeHookFn = fn;
            if (name === "execute.after") afterHookFn = fn;
          },
        },
      } as unknown as Parameters<typeof setup>[0],
      { openchamberDataDir: tmpDataDir }
    );

    const targetFile = path.join(tmpWorkspaceDir, "tracked.txt");
    fs.writeFileSync(targetFile, "v1", "utf8");
    const sessionID = `ses_read_stats_${Date.now()}`;
    const expectedKey = `${sessionID}::${path.resolve(targetFile)}`;
    createdReadKeys.push(expectedKey);

    const globalSymbols = globalThis as unknown as Record<
      symbol,
      Map<string, FileReadSnapshot> | undefined
    >;
    const readStats = globalSymbols[READ_STATS_KEY];
    expect(readStats).toBeInstanceOf(Map);

    // 1. Read the file so readStats records its { mtimeMs, size } snapshot
    const readEvent = {
      tool: "read",
      sessionID,
      input: { path: "tracked.txt" },
      result: "v1",
    };
    await beforeHookFn!(readEvent);
    await afterHookFn!(readEvent);

    const initialSnapshot = readStats!.get(expectedKey);
    const initialStat = fs.statSync(targetFile);
    expect(initialSnapshot).toEqual({ mtimeMs: initialStat.mtimeMs, size: initialStat.size });

    // 2. Externally mutate the file on disk (different size and mtimeMs)
    fs.writeFileSync(targetFile, "v2 external modification", "utf8");
    const futureTime = new Date(Date.now() + 5000);
    fs.utimesSync(targetFile, futureTime, futureTime);

    // 3. Blind write against the stale snapshot throws GuardViolationError
    const staleWriteEvent = {
      tool: "write",
      sessionID,
      input: { path: "tracked.txt", content: "overwrite" },
    };
    await expect(beforeHookFn!(staleWriteEvent)).rejects.toThrow(GuardViolationError);
    await expect(beforeHookFn!(staleWriteEvent)).rejects.toThrow("File changed since your last Read");

    // 4. Re-reading refreshes the snapshot so the subsequent write is allowed and updates the snapshot
    await beforeHookFn!(readEvent);
    await afterHookFn!(readEvent);

    const refreshedSnapshot = readStats!.get(expectedKey);
    const refreshedStat = fs.statSync(targetFile);
    expect(refreshedSnapshot).toEqual({ mtimeMs: refreshedStat.mtimeMs, size: refreshedStat.size });

    await expect(beforeHookFn!(staleWriteEvent)).resolves.toBeUndefined();
    fs.writeFileSync(targetFile, "overwrite", "utf8");
    await afterHookFn!({
      tool: "write",
      sessionID,
      input: { path: "tracked.txt", content: "overwrite" },
      result: "ok",
    });

    const postWriteStat = fs.statSync(targetFile);
    expect(readStats!.get(expectedKey)).toEqual({
      mtimeMs: postWriteStat.mtimeMs,
      size: postWriteStat.size,
    });
  });

  it("pre-warms isSquadWorker metadata in context hook: normal executor sees escalate_to_stronger on turn 1 while Squad workers hide escalation tools and get non-blocking nudges", async () => {
    const sessionHooks: Record<string, (event: Record<string, unknown>) => Promise<void>> = {};
    let beforeHookFn: ((event: Record<string, unknown>) => Promise<void>) | undefined;
    let afterHookFn: ((event: Record<string, unknown>) => Promise<void>) | undefined;
    const switchModelCalls: Array<{ sessionID: string; model: unknown }> = [];

    const squadSessionID = "ses_squad_worker";
    const normalSessionID = "ses_normal_executor";

    await setup(
      {
        directory: tmpWorkspaceDir,
        session: {
          hook: async (name: string, fn: (event: Record<string, unknown>) => Promise<void>) => {
            sessionHooks[name] = fn;
          },
          get: async ({ sessionID }: { sessionID: string }) => {
            if (sessionID === squadSessionID) {
              return {
                id: sessionID,
                metadata: {
                  openchamber: { kind: "workflow-agent", poolId: "pool_123" },
                },
              };
            }
            return { id: sessionID, metadata: {} };
          },
          switchModel: async (input: { sessionID: string; model: unknown }) => {
            switchModelCalls.push(input);
          },
        },
        tool: {
          hook: async (
            name: "execute.before" | "execute.after",
            fn: (event: Record<string, unknown>) => Promise<void>
          ) => {
            if (name === "execute.before") beforeHookFn = fn;
            if (name === "execute.after") afterHookFn = fn;
          },
        },
      } as unknown as Parameters<typeof setup>[0],
      {
        openchamberDataDir: tmpDataDir,
        escalationBaseModel: "openai/gpt-4o-mini",
        escalationStrongerModel: "openai/gpt-4o",
        decisionStruggleEnabled: false,
      }
    );

    // Normal executor: context hook pre-warms isSquadWorker -> false, exposing escalate_to_stronger immediately on turn 1
    const normalTools: Array<{ name: string }> = [
      { name: "subagent" },
      { name: "escalate_to_stronger" },
      { name: "return_to_executor" },
    ];
    await sessionHooks["context"]!({
      sessionID: normalSessionID,
      agent: "executor",
      messages: [],
      tools: normalTools,
    });
    expect(normalTools.map((t) => t.name)).toEqual(["subagent", "escalate_to_stronger"]);

    // Squad worker: context hook pre-warms isSquadWorker -> true, hiding both escalation tools
    const squadTools: Array<{ name: string }> = [
      { name: "subagent" },
      { name: "escalate_to_stronger" },
      { name: "return_to_executor" },
    ];
    await sessionHooks["context"]!({
      sessionID: squadSessionID,
      agent: "executor",
      messages: [],
      tools: squadTools,
    });
    expect(squadTools.map((t) => t.name)).toEqual(["subagent"]);

    // Trigger 2 consecutive shell failures on the Squad worker
    await afterHookFn!({
      tool: "shell",
      sessionID: squadSessionID,
      agent: "executor",
      status: "error",
      input: { command: "npm test" },
      result: { content: [{ type: "text", text: "Exit code: 1" }] },
    });
    const secondFailure = {
      tool: "shell",
      sessionID: squadSessionID,
      agent: "executor",
      status: "error",
      input: { command: "npm test" },
      result: { content: [{ type: "text", text: "Exit code: 1" }] },
    };
    await afterHookFn!(secondFailure);

    // Squad worker gets non-blocking [ESCALATION NUDGE] without switchModel
    const nudgeText = secondFailure.result.content.map((c) => c.text).join("\n");
    expect(nudgeText).toContain("[ESCALATION NUDGE]");
    expect(nudgeText).toContain("openchamber_report");
    expect(nudgeText).toContain("summary:");
    expect(switchModelCalls).toEqual([]);

    // Subsequent mutating tool calls remain unblocked for Squad workers
    await expect(
      beforeHookFn!({
        tool: "shell",
        sessionID: squadSessionID,
        agent: "executor",
        input: { command: "echo still allowed" },
      })
    ).resolves.toBeUndefined();
  });

  it("retries isSquadWorker via setup() after a transient session.get error instead of permanently caching false", async () => {
    const sessionHooks: Record<string, (event: Record<string, unknown>) => Promise<void>> = {};
    let getCalls = 0;

    await setup(
      {
        directory: tmpWorkspaceDir,
        session: {
          hook: async (name: string, fn: (event: Record<string, unknown>) => Promise<void>) => {
            sessionHooks[name] = fn;
          },
          get: async ({ sessionID }: { sessionID: string }) => {
            getCalls++;
            if (getCalls === 1) {
              throw new Error("transient session lookup failure");
            }
            return {
              id: sessionID,
              metadata: {
                openchamber: { kind: "workflow-agent", poolId: "pool_retry" },
              },
            };
          },
        },
      } as unknown as Parameters<typeof setup>[0],
      {
        openchamberDataDir: tmpDataDir,
        decisionStruggleEnabled: false,
      }
    );

    const firstTools: Array<{ name: string }> = [
      { name: "subagent" },
      { name: "escalate_to_stronger" },
      { name: "return_to_executor" },
    ];
    await sessionHooks["context"]!({
      sessionID: "ses_transient_squad",
      agent: "executor",
      messages: [],
      tools: firstTools,
    });
    expect(getCalls).toBe(1);
    expect(firstTools.map((t) => t.name)).toEqual(["subagent", "escalate_to_stronger"]);

    // Next turn retries session.get, resolves true, and hides escalation tools
    const secondTools: Array<{ name: string }> = [
      { name: "subagent" },
      { name: "escalate_to_stronger" },
      { name: "return_to_executor" },
    ];
    await sessionHooks["context"]!({
      sessionID: "ses_transient_squad",
      agent: "executor",
      messages: [],
      tools: secondTools,
    });
    expect(getCalls).toBe(2);
    expect(secondTools.map((t) => t.name)).toEqual(["subagent"]);
  });

  it("respects escalationGuardEnabled: false consistently across registration and subagent prompts", async () => {
    const addedTools: Array<{ name?: string }> = [];
    let beforeHookFn: ((event: Record<string, unknown>) => Promise<void>) | undefined;
    const subagentDraft = {
      description: "original\n\nAvailable subagents:\n- explore: search",
      input: { type: "object" },
    };

    await setup(
      {
        directory: tmpWorkspaceDir,
        tool: {
          transform: async (cb: (editor: {
            add: (tool: { name?: string }) => void;
            update: (id: string, fn: (draft: { description: string; input?: unknown }) => void) => void;
            get: () => { description: string; input?: unknown };
          }) => void) => {
            cb({
              add: (t) => addedTools.push(t),
              update: (id, fn) => {
                if (id === "subagent") fn(subagentDraft);
              },
              get: () => subagentDraft,
            });
          },
          hook: async (
            name: "execute.before" | "execute.after",
            fn: (event: Record<string, unknown>) => Promise<void>
          ) => {
            if (name === "execute.before") beforeHookFn = fn;
          },
        },
      } as unknown as Parameters<typeof setup>[0],
      {
        openchamberDataDir: tmpDataDir,
        escalationGuardEnabled: false,
      }
    );

    expect(addedTools).toEqual([]);
    const subagentEvent = {
      tool: "subagent",
      sessionID: "ses_no_escalation",
      input: {
        category: "implement",
        description: "Test prompt without escalation",
        prompt: "Do task",
      } as Record<string, unknown>,
    };
    await beforeHookFn!(subagentEvent);
    expect(subagentEvent.input.prompt).toContain("[SUBAGENT CONTRACT]");
    expect(subagentEvent.input.prompt).not.toContain("append_note");
    expect(subagentEvent.input.prompt).not.toContain("[SUBAGENT NOTEPAD DIRECTIVE]");
  });
});
