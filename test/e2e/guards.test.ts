import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "fs";
import * as path from "path";
import { createRealOpenCodeHarness, RealOpenCodeHarness } from "../harness/real-harness";
import { createWriteExistingFileGuard } from "../../src/guards/write-guard";
import { createToolOutputTruncator } from "../../src/guards/output-truncator";
import { createPrometheusGuard } from "../../src/guards/prometheus-guard";
import { GuardViolationError } from "../../src/types";

describe("Tool Guards E2E and Unit Integration", () => {
  let harness: RealOpenCodeHarness;

  beforeEach(async () => {
    harness = await createRealOpenCodeHarness();
  });

  afterEach(async () => {
    await harness.dispose();
  });

  it("Test 1: Write guard rejects modifying existing file without reading it first", () => {
    const readSet = new Set<string>();
    const guard = createWriteExistingFileGuard(readSet);
    const filePath = path.join(harness.workspaceDir, "existing.txt");
    fs.writeFileSync(filePath, "hello");

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath, content: "world" },
      });
    }).toThrow(GuardViolationError);
  });

  it("Test 2: Write guard allows modifying existing file after reading it", () => {
    const readSet = new Set<string>();
    const guard = createWriteExistingFileGuard(readSet);
    const filePath = path.join(harness.workspaceDir, "existing.txt");
    fs.writeFileSync(filePath, "hello");

    guard.trackRead(filePath);

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath, content: "world" },
      });
    }).not.toThrow();

    const fileContent = "updated";
    fs.writeFileSync(filePath, fileContent);
    expect(fs.readFileSync(filePath, "utf8")).toBe("updated");
  });

  it("Test 3: Tool output truncator truncates output exceeding limit", () => {
    const truncator = createToolOutputTruncator(50_000);
    const largeContent = "a".repeat(65_000);
    const context = {
      tool: "read",
      args: { filePath: "large.txt" },
      result: largeContent,
    };

    truncator.afterToolExecute(context);

    const byteLen = Buffer.byteLength(context.result, "utf8");
    expect(byteLen).toBeLessThanOrEqual(51_000);
    expect(context.result).toContain("[Output truncated by guardrail:");
  });

  it("Test 4: Prometheus guard restricts non-markdown file editing", () => {
    const guard = createPrometheusGuard();

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        agent: "prometheus",
        args: { filePath: "src/main.ts", content: "code" },
      });
    }).toThrow(GuardViolationError);

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        agent: "prometheus",
        args: { filePath: "docs/plan.md", content: "# Plan" },
      });
    }).not.toThrow();
  });

  it("Full E2E Harness smoke test with session creation and prompting", async () => {
    const session = await harness.createSession({ title: "Guards E2E Session" });
    expect(session).toBeDefined();

    harness.mockProvider.enqueueText("Hello from mock model");
    const res = await harness.promptSession(session.id, "Hello");
    expect(res).toBeDefined();
  });
});
