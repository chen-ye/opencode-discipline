import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  plugin,
  setup,
} from "../../src/index.js";

describe("Pure OpenCode v2 Plugin Entrypoint (`src/index.ts`)", () => {
  let tmpDataDir: string;

  beforeEach(() => {
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "oc-index-test-"));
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
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  it("augments native subagent (preserving host header and Available subagents), refreshes categories in context hook, and appends advisories in execute.after", async () => {
    expect(plugin.id).toBe("opencode-discipline");
    expect("server" in (plugin as Record<string, unknown>)).toBe(false);

    const addedTools: unknown[] = [];
    const updatedTools: Record<string, { description: string; input?: unknown }> = {};
    const sessionHooks: Record<string, (event: any) => Promise<void>> = {};
    let beforeHookFn: ((event: any) => Promise<void>) | undefined;
    let afterHookFn: ((event: any) => Promise<void>) | undefined;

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
        directory: process.cwd(),
        session: {
          hook: async (name: string, fn: (event: any) => Promise<void>) => {
            sessionHooks[name] = fn;
          },
          get: async ({ sessionID }: { sessionID: string }) =>
            sessionID === "ses_existing_architect" ? { id: sessionID, agent: "architect" } : undefined,
        },
        tool: {
          transform: async (cb) => {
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
          hook: async (name, fn) => {
            if (name === "execute.before") beforeHookFn = fn;
            if (name === "execute.after") afterHookFn = fn;
          },
        },
      } as any,
      { openchamberDataDir: tmpDataDir }
    );

    // Paired absence + presence check: zero duplicate delegation tools added, escalation and notepad tools registered, and native subagent augmented while keeping host header & Available subagents
    expect(addedTools.map((t) => (t as { name?: string }).name)).toEqual([
      "escalate_to_stronger",
      "return_to_executor",
      "append_note",
      "read_notes",
    ]);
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
    expect((contextEvent.messages[0] as string)).toContain(
      "[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]"
    );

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

    // execute.before on sessionID resume without agent resolves the child session's existing agent (preventing v2.3.0 "Agent undefined cannot run as a subagent")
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

    // execute.after: grep output appends [Agent Usage Reminder] as a separate text block
    const grepOutput = "match line\n".repeat(10);
    const grepAfterEvent = {
      tool: "grep",
      sessionID: "ses_orchestrator",
      agent: "orchestrator",
      result: {
        content: [{ type: "text", text: grepOutput }],
      },
    };
    await afterHookFn!(grepAfterEvent);
    expect(grepAfterEvent.result.content).toHaveLength(2);
    expect(grepAfterEvent.result.content[0]!.text).toBe(grepOutput);
    expect(grepAfterEvent.result.content[1]!.text).toContain("[Agent Usage Reminder]");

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

    // Compaction hook injects post-compaction directive into v2 system array
    const compactionEvent = {
      sessionID: "ses_1",
      system: [{ type: "text", text: "Base system" }],
    };
    await sessionHooks["compaction"]!(compactionEvent);
    expect(
      compactionEvent.system.some((p) =>
        p.text.includes("[CRITICAL POST-COMPACTION DIRECTIVE: Maintain todo discipline")
      )
    ).toBe(true);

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

  it("respects notepadToolsEnabled: false and escalationGuardEnabled: false consistently across registration and subagent prompts", async () => {
    const addedTools: Array<{ name?: string }> = [];
    let beforeHookFn: ((event: any) => Promise<void>) | undefined;
    const subagentDraft = {
      description: "original\n\nAvailable subagents:\n- explore: search",
      input: { type: "object" },
    };

    await setup(
      {
        directory: process.cwd(),
        tool: {
          transform: async (cb) => {
            cb({
              add: (t) => addedTools.push(t),
              update: (id, fn) => {
                if (id === "subagent") fn(subagentDraft);
              },
              get: () => subagentDraft,
            });
          },
          hook: async (name, fn) => {
            if (name === "execute.before") beforeHookFn = fn;
          },
        },
      } as any,
      {
        openchamberDataDir: tmpDataDir,
        notepadToolsEnabled: false,
        escalationGuardEnabled: false,
      }
    );

    expect(addedTools).toEqual([]);
    const subagentEvent = {
      tool: "subagent",
      sessionID: "ses_no_notepad",
      input: {
        category: "implement",
        description: "Test no-notepad prompt",
        prompt: "Do task",
      } as Record<string, unknown>,
    };
    await beforeHookFn!(subagentEvent);
    expect(subagentEvent.input.prompt).toContain("[SUBAGENT CONTRACT]");
    expect(subagentEvent.input.prompt).not.toContain("append_note");
    expect(subagentEvent.input.prompt).not.toContain("[SUBAGENT NOTEPAD DIRECTIVE]");
  });
});
