import { describe, it, expect } from "bun:test";
import {
  plugin,
  server,
  setup,
  createAutoBackgroundPromoter,
  TODOWRITE_SCHEMA_DESCRIPTION,
  COMPACTION_DIRECTIVE,
  INTERACTIVE_PROMPT_WARNING,
  type OpenCodeV2ToolDefinition,
} from "../../src/index";

describe("Unified OpenCode v2 Plugin Entrypoint (`src/index.ts`)", () => {
  it("exports plugin object with id 'opencode-discipline' and setup function", () => {
    expect(plugin).toBeDefined();
    expect(plugin.id).toBe("opencode-discipline");
    expect(typeof plugin.setup).toBe("function");
  });

  it("exports server function for v1 compatibility", () => {
    expect(typeof server).toBe("function");
  });

  it("exports setup function", () => {
    expect(typeof setup).toBe("function");
  });

  it("server returns hooks object containing delegate_task and hook handlers", async () => {
    const mockClient = {
      createSession: async () => ({
        prompt: async () => ({ result: "ok" }),
      }),
    };
    const srv = await server(
      { client: mockClient, directory: process.cwd() } as any,
      { intentGateEnabled: true }
    );
    expect(srv).toBeDefined();
    expect(srv.tool).toBeDefined();
    expect(srv.tool!.delegate_task).toBeDefined();
    expect(typeof srv["tool.definition"]).toBe("function");
    expect(typeof srv["tool.execute.before"]).toBe("function");
    expect(typeof srv["tool.execute.after"]).toBe("function");
    expect(typeof srv["chat.message"]).toBe("function");
    expect(typeof srv["experimental.chat.messages.transform"]).toBe("function");
    expect(typeof srv["experimental.session.compacting"]).toBe("function");
  });

  it("setup registers delegate_task, todowrite update, session hooks, and native auto-background promotion on v2 context", async () => {
    const registeredTools: OpenCodeV2ToolDefinition[] = [];
    const updatedTools: Record<string, { description: string; execute?: (input: unknown, ctx?: unknown) => Promise<unknown> }> = {};
    const sessionHooks: Record<string, (event: any) => Promise<void>> = {};
    const promotedSessions: string[] = [];
    let beforeHookFn: ((event: any) => Promise<void>) | undefined;
    let afterHookFn: ((event: any) => Promise<void>) | undefined;

    let nativeSubagentCalls: any[] = [];
    const mockNativeSubagentDraft = {
      description: "native subagent",
      execute: async (input: any) => {
        nativeSubagentCalls.push(input);
        return {
          output: { sessionID: input.sessionID || "ses_native_v2_999", status: "completed" },
          content: `Native v2 subagent executed: ${input.description}`,
        };
      },
    };

    await setup({
      directory: process.cwd(),
      session: {
        hook: async (name: string, fn: (event: any) => Promise<void>) => {
          sessionHooks[name] = fn;
        },
        background: async ({ sessionID }: { sessionID: string }) => {
          promotedSessions.push(sessionID);
        },
      },
      tool: {
        transform: async (cb) => {
          cb({
            add: (t) => registeredTools.push(t),
            update: (id, fn) => {
              if (id === "subagent") {
                fn(mockNativeSubagentDraft);
                updatedTools[id] = mockNativeSubagentDraft;
                return;
              }
              const draft = { description: "original" };
              fn(draft);
              updatedTools[id] = draft;
            },
          });
        },
        hook: async (name, fn) => {
          if (name === "execute.before") beforeHookFn = fn;
          if (name === "execute.after") afterHookFn = fn;
        },
      },
    } as any);

    const names = registeredTools.map((t) => t.name);
    expect(names).toEqual(["delegate_task", "task_status", "task_cancel"]);
    for (const tool of registeredTools) {
      expect(tool.options?.codemode).toBe(false);
    }

    // Verify todowrite description override on v2 tool.transform
    expect(updatedTools["todowrite"]?.description).toBe(TODOWRITE_SCHEMA_DESCRIPTION);

    // Verify unified bridge: calling `delegate_task` on v2 invokes the captured native `subagent` executor
    const delegateTool = registeredTools[0]!;
    const delOut = (await delegateTool.execute({
      category: "quick",
      description: "Check unified path",
      prompt: "Inspect codebase",
    })) as { content: string; metadata?: Record<string, unknown> };
    expect(nativeSubagentCalls.length).toBe(1);
    expect(delOut.metadata?.sessionId).toBe("ses_native_v2_999");
    expect(delOut.metadata?.result).toContain("Native v2 subagent executed");

    // Verify calling native `subagent` directly gets enriched in execute.before
    const subagentBeforeEvent = {
      tool: "subagent",
      sessionID: "ses_parent",
      input: {
        agent: "explore",
        category: "quick",
        description: "Direct native subagent call",
        prompt: "Find auth routes",
      } as Record<string, unknown>,
    };
    await beforeHookFn!(subagentBeforeEvent);
    expect(subagentBeforeEvent.input.prompt).toContain("[SUBAGENT NOTEPAD DIRECTIVE]");
    expect(subagentBeforeEvent.input.model).toBeDefined();

    // Verify native shell interactive stdin prompt detection in execute.after
    const shellAfterEvent = {
      tool: "shell",
      sessionID: "ses_parent",
      result: {
        content: [{ type: "text", text: "Overwrite config? [y/N] " }],
      },
    };
    await afterHookFn!(shellAfterEvent);
    expect(shellAfterEvent.result.content[0]!.text).toContain(
      INTERACTIVE_PROMPT_WARNING.trim()
    );

    // Verify native auto-background promotion via session.background({ sessionID }) when wait_ms_before_async expires
    await beforeHookFn!({
      tool: "shell",
      sessionID: "ses_auto_bg",
      id: "call_slow_1",
      input: {
        command: "bun run dev",
        wait_ms_before_async: 20,
      },
    });
    await new Promise((r) => setTimeout(r, 45));
    expect(promotedSessions).toContain("ses_auto_bg");

    // Verify fast completion clears the timer before promotion fires
    const fastPromoted: string[] = [];
    const promoter = createAutoBackgroundPromoter({
      defaultWaitMs: 50,
      promote: (sid) => {
        fastPromoted.push(sid);
      },
    });
    promoter.beforeToolExecute({
      tool: "shell",
      sessionID: "ses_fast",
      callID: "call_fast_1",
      args: { command: "echo hi" },
    });
    promoter.afterToolExecute({
      tool: "shell",
      sessionID: "ses_fast",
      callID: "call_fast_1",
    });
    await new Promise((r) => setTimeout(r, 70));
    expect(fastPromoted).toEqual([]);

    // Verify v2 session.hook("prompt") applies IntentGate
    expect(sessionHooks["prompt"]).toBeDefined();
    const promptEvent = { prompt: { text: "ulw implement auth" } };
    await sessionHooks["prompt"]!(promptEvent);
    expect(promptEvent.prompt.text).toContain("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]");

    // Verify v2 session.hook("compaction") injects COMPACTION_DIRECTIVE into system array
    expect(sessionHooks["compaction"]).toBeDefined();
    const compactionEvent = {
      sessionID: "ses_1",
      system: [{ type: "text", text: "Base system" }],
    };
    await sessionHooks["compaction"]!(compactionEvent);
    expect(compactionEvent.system.some((p) => p.text.includes(COMPACTION_DIRECTIVE))).toBe(true);

    // Verify notepadGuard is wired on v2 execute.before
    await expect(
      beforeHookFn!({
        tool: "write",
        sessionID: "ses_1",
        input: { filePath: ".omo/notepads/learnings.md", content: "overwrite" },
      })
    ).rejects.toThrow(/append-only/);
  });
});
