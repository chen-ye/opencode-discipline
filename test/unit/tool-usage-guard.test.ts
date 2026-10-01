import { describe, it, expect } from "bun:test";
import { createToolUsageGuard, BASH_READ_WARNING, ORCHESTRATOR_SEARCH_REMINDER } from "../../src/guards/tool-usage-guard";
import { createJsonErrorRecovery } from "../../src/guards/json-error-recovery";

describe("Tool Usage Guard", () => {
  it("warns when simple cat/head/tail commands are called via bash tool", () => {
    const guard = createToolUsageGuard();

    const catResult = guard.beforeToolExecute({
      tool: "bash",
      args: { command: "cat file.txt" },
    });
    expect(catResult?.warning).toBe(BASH_READ_WARNING);

    const headResult = guard.beforeToolExecute({
      tool: "bash",
      args: { command: "head -n 20 src/index.ts" },
    });
    expect(headResult?.warning).toBe(BASH_READ_WARNING);

    const normalCmd = guard.beforeToolExecute({
      tool: "bash",
      args: { command: "bun test" },
    });
    expect(normalCmd).toBeNull();
  });

  it("appends agent usage reminder when search tools are executed directly", () => {
    const guard = createToolUsageGuard();
    const ctx = {
      tool: "grep",
      result: "Found 3 matches",
    };

    guard.afterToolExecute(ctx);
    expect(ctx.result).toContain("[Agent Usage Reminder]");
    expect(ctx.result).toContain(ORCHESTRATOR_SEARCH_REMINDER.trim());
  });
});

describe("JSON Error Recovery Guard", () => {
  it("appends immediate recovery reminder when output contains JSON parse error", () => {
    const recovery = createJsonErrorRecovery();
    const ctx = {
      tool: "some_tool",
      result: "SyntaxError: Unexpected token '}' in JSON at position 42",
    };

    recovery.afterToolExecute(ctx);
    expect(ctx.result).toContain("[JSON PARSE ERROR - IMMEDIATE ACTION REQUIRED]");
  });

  it("does not touch normal output", () => {
    const recovery = createJsonErrorRecovery();
    const ctx = {
      tool: "some_tool",
      result: "Clean tool execution output",
    };

    recovery.afterToolExecute(ctx);
    expect(ctx.result).toBe("Clean tool execution output");
  });
});
