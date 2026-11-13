import { describe, it, expect } from "bun:test";
import { createToolUsageGuard } from "../../src/guards/tool-usage-guard.js";
import { createJsonErrorRecovery } from "../../src/guards/json-error-recovery.js";

describe("Tool Usage Guard", () => {
  it("warns when simple cat/head/tail commands are called via bash or native shell tool, and ignores normal commands", () => {
    const guard = createToolUsageGuard();

    const bashCat = guard.beforeToolExecute({
      tool: "bash",
      args: { command: "cat file.txt" },
    });
    expect(bashCat?.warning).toContain(
      "[Tool Usage Warning] Prefer the Read tool over `cat`/`head`/`tail`"
    );

    const shellHead = guard.beforeToolExecute({
      tool: "shell",
      args: { command: "head -n 20 src/index.ts" },
    });
    expect(shellHead?.warning).toContain(
      "[Tool Usage Warning] Prefer the Read tool over `cat`/`head`/`tail`"
    );

    const normalCmd = guard.beforeToolExecute({
      tool: "shell",
      args: { command: "bun test" },
    });
    expect(normalCmd).toBeNull();
  });

  it("skips search reminders for subagent/specialist roles while appending up to 3 reminders per orchestrator session across v2 result shapes", () => {
    const guard = createToolUsageGuard();

    // Non-orchestrator roles (explore, librarian, architect, critic, analyst, designer, reviewer, thermos-reviewer, planner, general) never get scolded
    for (const specialist of ["explore", "librarian", "architect", "critic", "analyst", "designer", "reviewer", "thermos-reviewer", "planner", "general"]) {
      const specialistCtx = {
        tool: "grep",
        sessionID: "ses_main",
        agent: specialist,
        result: "Found 3 matches",
      };
      guard.afterToolExecute(specialistCtx);
      expect(specialistCtx.result).toBe("Found 3 matches");
    }

    // Orchestrator session 'ses_main' still has all 3 reminders available and appends a separate text part without mutating output or content[0]
    for (let i = 1; i <= 3; i++) {
      const v2Envelope = {
        output: { content: `Search output ${i}` },
        content: [{ type: "text", text: `Search part ${i}` }],
      };
      guard.afterToolExecute({
        tool: "grep",
        sessionID: "ses_main",
        agent: "orchestrator",
        result: v2Envelope,
      });
      expect(v2Envelope.output.content).toBe(`Search output ${i}`);
      expect(v2Envelope.content).toHaveLength(2);
      expect(v2Envelope.content[0]!.text).toBe(`Search part ${i}`);
      expect(v2Envelope.content[1]!.text).toContain("[Agent Usage Reminder]");
      expect(v2Envelope.content[1]!.text).toContain('delegate via `subagent` with agent "explore"');
    }

    // 4th search in 'ses_main' is capped
    const fourthMain = {
      tool: "glob",
      sessionID: "ses_main",
      agent: "orchestrator",
      result: "src/index.ts",
    };
    guard.afterToolExecute(fourthMain);
    expect(fourthMain.result).toBe("src/index.ts");

    // A separate orchestrator session 'ses_other' has its own independent 3-reminder budget
    const otherSession = {
      tool: "webfetch",
      sessionID: "ses_other",
      agent: "executor",
      result: "Fetched doc",
    };
    guard.afterToolExecute(otherSession);
    expect(otherSession.result).toContain("[Agent Usage Reminder]");
  });
});

describe("JSON Error Recovery Guard", () => {
  it("appends immediate recovery reminder on JSON syntax error and leaves clean output untouched", () => {
    const recovery = createJsonErrorRecovery();
    const errorCtx = {
      tool: "some_tool",
      result: "SyntaxError: Unexpected token '}' in JSON at position 42",
    };

    recovery.afterToolExecute(errorCtx);
    expect(errorCtx.result).toContain("[JSON PARSE ERROR - IMMEDIATE ACTION REQUIRED]");

    const cleanCtx = {
      tool: "some_tool",
      result: "Clean tool execution output",
    };
    recovery.afterToolExecute(cleanCtx);
    expect(cleanCtx.result).toBe("Clean tool execution output");
  });
});
