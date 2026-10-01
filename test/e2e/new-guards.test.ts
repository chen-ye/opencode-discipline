import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "fs";
import * as path from "path";
import { createRealOpenCodeHarness, RealOpenCodeHarness } from "../harness/real-harness";
import { createDirectoryReadmeInjector } from "../../src/guards/directory-readme-injector";
import { createToolUsageGuard, BASH_READ_WARNING, ORCHESTRATOR_SEARCH_REMINDER } from "../../src/guards/tool-usage-guard";
import { createJsonErrorRecovery } from "../../src/guards/json-error-recovery";
import { createMonitorTools, stopAllMonitors } from "../../src/tools/monitor";

describe("New Guards & Tools Black-Box & Harness Integration", () => {
  let harness: RealOpenCodeHarness;

  beforeEach(async () => {
    harness = await createRealOpenCodeHarness();
  });

  afterEach(async () => {
    stopAllMonitors();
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

    // Check bash cat warning
    const catCheck = guard.beforeToolExecute({
      tool: "bash",
      args: { command: "cat package.json" },
    });
    expect(catCheck?.warning).toBe(BASH_READ_WARNING);

    // Check search tool reminder
    const grepCtx = {
      tool: "grep",
      args: { pattern: "test" },
      result: "match 1\nmatch 2",
    };
    guard.afterToolExecute(grepCtx);
    expect(grepCtx.result).toContain("[Agent Usage Reminder]");
    expect(grepCtx.result).toContain(ORCHESTRATOR_SEARCH_REMINDER.trim());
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

  it("Test 4: monitor subsystem launches background process, streams logs, and terminates cleanly", async () => {
    const monitorTools = createMonitorTools({ workspaceRoot: harness.workspaceDir });

    const startRes = await monitorTools.monitor_start.execute({
      command: "sh -c 'echo \"background server ready\"; while true; do sleep 1; done'",
      id: "e2e-daemon",
    });

    expect(startRes.status).toBe("running");
    expect(startRes.pid).toBeDefined();

    // Give process 250ms to print output
    await new Promise((r) => setTimeout(r, 250));

    const listRes = await monitorTools.monitor_list.execute();
    expect(listRes.monitors.some((m) => m.id === "e2e-daemon")).toBe(true);

    const outRes = await monitorTools.monitor_output.execute({ id: "e2e-daemon" });
    expect(outRes.output).toContain("background server ready");

    const stopRes = await monitorTools.monitor_stop.execute({ id: "e2e-daemon" });
    expect(stopRes.status).toBe("stopped");
  });

  it("Test 5: Live server session end-to-end integration with harness client", async () => {
    const session = await harness.createSession({ title: "New Guards E2E Session" });
    expect(session).toBeDefined();

    harness.mockProvider.enqueueText("Acknowledged. All guards operational.");
    const res = await harness.promptSession(session.id || session.data?.id, "Status check");
    expect(res).toBeDefined();
  }, 30_000);
});
