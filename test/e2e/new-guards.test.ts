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
});
