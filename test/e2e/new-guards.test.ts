import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "fs";
import * as path from "path";
import { createRealOpenCodeHarness, RealOpenCodeHarness } from "../harness/real-harness";
import { createDirectoryReadmeInjector } from "../../src/guards/directory-readme-injector";
import { createToolUsageGuard } from "../../src/guards/tool-usage-guard";
import { createJsonErrorRecovery } from "../../src/guards/json-error-recovery";
import { createNotepadWriteGuard } from "../../src/guards/notepad-write-guard";
import { createAutoBackgroundPromoter } from "../../src/index";
import { GuardViolationError } from "../../src/types";

describe("New Guards & Tools Black-Box & Harness Integration", () => {
  let harness: RealOpenCodeHarness;

  beforeEach(async () => {
    harness = await createRealOpenCodeHarness();
  });

  afterEach(async () => {
    await harness.dispose();
  });

  it("Test 1: directoryReadmeInjector injects directory README.md on read tool execution in real workspace", async () => {
    const subDir = path.join(harness.workspaceDir, "packages", "utils");
    fs.mkdirSync(subDir, { recursive: true });

    const readmePath = path.join(subDir, "README.md");
    fs.writeFileSync(readmePath, "# Utils Package\nInternal utility functions.");

    const codeFilePath = path.join(subDir, "index.ts");
    fs.writeFileSync(codeFilePath, "export const add = (a: number, b: number) => a + b;");

    const injector = createDirectoryReadmeInjector({ workspaceRoot: harness.workspaceDir });
    const context = {
      tool: "read",
      args: { filePath: "packages/utils/index.ts" },
      result: "export const add = (a: number, b: number) => a + b;",
    };

    await injector.afterToolExecute(context, harness.workspaceDir);

    expect(typeof context.result).toBe("string");
    expect(context.result).toContain("[Directory README:");
    expect(context.result).toContain("# Utils Package");
    expect(context.result).toContain("Internal utility functions.");
  });

  it("Test 2: toolUsageGuard intercepts simple cat/head/tail commands in bash and search tools", async () => {
    const guard = createToolUsageGuard();

    const catCheck = guard.beforeToolExecute({
      tool: "bash",
      args: { command: "cat package.json" },
    });
    expect(catCheck?.warning).toContain(
      "[Tool Usage Warning] Prefer the Read tool over `cat`/`head`/`tail`"
    );

    const grepCtx = {
      tool: "grep",
      args: { pattern: "test" },
      result: "match 1\nmatch 2",
    };
    guard.afterToolExecute(grepCtx);
    expect(grepCtx.result).toContain("[Agent Usage Reminder]");
    expect(grepCtx.result).toContain('delegate via `subagent` with agent "explore"');
  });

  it("Test 3: jsonErrorRecovery detects tool syntax errors and appends immediate guidance", async () => {
    const recovery = createJsonErrorRecovery();
    const ctx = {
      tool: "custom_mcp_tool",
      result: "Failed to parse JSON: SyntaxError: Unexpected end of JSON input at position 10",
    };

    recovery.afterToolExecute(ctx);
    expect(ctx.result).toContain("[JSON PARSE ERROR - IMMEDIATE ACTION REQUIRED]");
    expect(ctx.result).toContain("STOP and do this NOW");
  });

  it("Test 4: notepadWriteGuard blocks overwrites to .omo/notepads/ and autoBackgroundPromoter promotes slow calls via session.background", async () => {
    const notepadGuard = createNotepadWriteGuard();
    expect(() =>
      notepadGuard.beforeToolExecute({
        tool: "write",
        args: { filePath: ".omo/notepads/learnings.md", content: "overwrite" },
      })
    ).toThrow(GuardViolationError);

    const promoted: string[] = [];
    const promoter = createAutoBackgroundPromoter({
      defaultWaitMs: 25,
      promote: (sessionID) => {
        promoted.push(sessionID);
      },
    });
    promoter.beforeToolExecute({
      tool: "shell",
      sessionID: "ses_e2e_bg",
      callID: "call_1",
      args: { command: "bun run dev" },
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(promoted).toEqual(["ses_e2e_bg"]);
  });

  it("Test 5: Live server session end-to-end integration with harness client", async () => {
    const session = await harness.createSession({ title: "New Guards E2E Session" });
    expect(session).toBeDefined();

    harness.mockProvider.enqueueText("Acknowledged. All guards operational.");
    const res = await harness.promptSession(session.id || session.data?.id, "Status check");
    expect(res).toBeDefined();
  }, 30_000);

  it("Test 6: Executor same-session switchModel escalation and return_to_executor works mid-turn against real OpenCode server", async () => {
    const escHarness = await createRealOpenCodeHarness({
      pluginConfig: {
        escalationBaseModel: "openai/gpt-4o-mini",
        escalationStrongerModel: "openai/gpt-4o",
        decisionStruggleEnabled: false,
      },
    });
    try {
      const session = await escHarness.createSession({
        agent: "executor",
        model: { providerID: "openai", id: "gpt-4o-mini" },
        title: "Escalation Mid-Turn E2E",
      });
      const sessionId = session.id || session.data?.id;

      escHarness.mockProvider.enqueueToolCall("escalate_to_stronger", {
        reason: "Unknown concurrency invariant",
      });
      escHarness.mockProvider.enqueueToolCall("return_to_executor", {
        guidance: "Use lock-free copy before dispatch.",
      });
      escHarness.mockProvider.enqueueText("Completed execution after Carbon guidance.");

      await escHarness.promptSession(sessionId, "Execute plan step 1");
      await fetch(`${escHarness.url}/api/experimental/session/${sessionId}/wait`, {
        method: "POST",
        headers: { Authorization: escHarness.authHeader },
      });

      const requests = escHarness.mockProvider.getRecordedRequests();
      expect(requests.length).toBeGreaterThanOrEqual(3);
      const readReqModel = (req: (typeof requests)[number] | undefined): unknown => {
        if (!req || typeof req.body !== "object" || req.body === null) return undefined;
        return (req.body as { model?: unknown }).model;
      };
      expect(readReqModel(requests[0])).toBe("gpt-4o-mini");
      expect(readReqModel(requests[1])).toBe("gpt-4o");
      expect(readReqModel(requests[2])).toBe("gpt-4o-mini");
    } finally {
      await escHarness.dispose();
    }
  }, 40_000);

  it("Test 7: Read-only explore subagent (write: deny, edit: deny) can invoke append_note and read_notes out-of-tree", async () => {
    const exploreSession = await harness.createSession({
      agent: "explore",
      title: "Explore Out-of-Tree Notes E2E",
    });
    const sessionId = exploreSession.id || exploreSession.data?.id;

    harness.mockProvider.enqueueToolCall("append_note", {
      category: "learning",
      content: "Found auth token parser in src/auth.ts",
      plan_id: "plan-e2e",
    });
    harness.mockProvider.enqueueToolCall("read_notes", {
      category: "learning",
      plan_id: "plan-e2e",
    });
    harness.mockProvider.enqueueText("Recorded and verified project note.");

    await harness.promptSession(sessionId, "Inspect auth and record your finding");
    await fetch(`${harness.url}/api/experimental/session/${sessionId}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    const recorded = harness.mockProvider.getRecordedRequests();
    const lastBody = recorded.at(-1)?.body;
    const rawMessages =
      lastBody && typeof lastBody === "object" ? (lastBody as { messages?: unknown }).messages : undefined;
    const lastMessages = JSON.stringify(Array.isArray(rawMessages) ? rawMessages : []);
    expect(lastMessages).toContain("Appended learning note");
    expect(lastMessages).toContain("Found auth token parser in src/auth.ts");
    expect(fs.existsSync(path.join(harness.workspaceDir, ".omo"))).toBe(false);
  }, 30_000);
});
