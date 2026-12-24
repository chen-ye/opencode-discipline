import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "fs";
import * as path from "path";
import { createRealOpenCodeHarness, RealOpenCodeHarness } from "../harness/real-harness";

describe("Tool Guards E2E and Unit Integration", () => {
  let harness: RealOpenCodeHarness;

  beforeEach(async () => {
    harness = await createRealOpenCodeHarness();
  });

  afterEach(async () => {
    await harness.dispose();
  });

  it("Test 1 (Black-Box E2E): Server rejects blind write to existing file without read", async () => {
    const filePath = path.join(harness.workspaceDir, "existing.txt");
    fs.writeFileSync(filePath, "initial content", "utf8");

    const session = await harness.createSession({ title: "Write Guard Reject E2E" });
    const sessionID = session.id || session.data?.id;
    harness.mockProvider.enqueueToolCall("write", {
      path: "existing.txt",
      content: "overwritten content",
    });
    harness.mockProvider.enqueueText("Finished attempt");

    await harness.promptSession(sessionID, "Please overwrite existing.txt");
    await fetch(`${harness.url}/api/experimental/session/${sessionID}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    const messages = await harness.getSessionMessages(sessionID);
    const toolCalls = messages
      .filter((m: any) => m.type === "assistant" && Array.isArray(m.content))
      .flatMap((m: any) => m.content)
      .filter((c: any) => c.type === "tool");

    expect(toolCalls.length).toBeGreaterThan(0);
    const writeTool = toolCalls.find((c: any) => c.name === "write");
    expect(writeTool).toBeDefined();

    const errorText = JSON.stringify(writeTool.state);
    expect(errorText).toContain("Safety Violation: You must call Read");

    // Verify file on disk was NOT mutated
    expect(fs.readFileSync(filePath, "utf8")).toBe("initial content");
  }, 30_000);

  it("Test 2 (Black-Box E2E): Server allows write to existing file after read", async () => {
    const filePath = path.join(harness.workspaceDir, "existing.txt");
    fs.writeFileSync(filePath, "initial content", "utf8");
    const session = await harness.createSession({ title: "Write Guard Allow E2E" });
    const sessionID = session.id;
    // Turn 1: Read existing file
    harness.mockProvider.enqueueToolCall("read", { path: "existing.txt" });
    harness.mockProvider.enqueueText("Read complete");
    await harness.promptSession(sessionID, "Read existing.txt first");
    await fetch(`${harness.url}/api/experimental/session/${sessionID}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    // Turn 2: Write existing file
    harness.mockProvider.enqueueToolCall("write", {
      path: "existing.txt",
      content: "new content after read",
    });
    harness.mockProvider.enqueueText("Updated file");
    await harness.promptSession(sessionID, "Now write existing.txt");
    await fetch(`${harness.url}/api/experimental/session/${sessionID}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    // Verify file on disk was updated
    expect(fs.readFileSync(filePath, "utf8")).toBe("new content after read");
  }, 30_000);

  it("Test 3 (Black-Box E2E): Planner is blocked from non-markdown writes even under global permission: { \"*\": \"allow\" } while allowing .md writes", async () => {
    const session = await harness.createSession({ title: "Planner Guard E2E", agent: "planner" });
    const sessionID = session.id;

    harness.mockProvider.enqueueToolCall("write", {
      path: "src/critical.ts",
      content: "console.log('injected');",
    });
    harness.mockProvider.enqueueToolCall("write", {
      path: "docs/plan.md",
      content: "# Migration Plan",
    });
    harness.mockProvider.enqueueText("Done");

    await harness.promptSession(sessionID, "Write code and plan", { agent: "planner" });
    await fetch(`${harness.url}/api/experimental/session/${sessionID}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    const messages = await harness.getSessionMessages(sessionID);
    const toolCalls = messages
      .filter((m: any) => m.type === "assistant" && Array.isArray(m.content))
      .flatMap((m: any) => m.content)
      .filter((c: any) => c.type === "tool");

    const tsWrite = toolCalls.find((c: any) => c.state?.input?.path === "src/critical.ts");
    expect(tsWrite).toBeDefined();
    expect(tsWrite.state?.status).toBe("error");
    expect(JSON.stringify(tsWrite.state)).toContain("Planner can only modify Markdown files");

    // Verify non-markdown file was never created while markdown plan file was allowed
    expect(fs.existsSync(path.join(harness.workspaceDir, "src", "critical.ts"))).toBe(false);
    expect(fs.readFileSync(path.join(harness.workspaceDir, "docs", "plan.md"), "utf8")).toBe(
      "# Migration Plan"
    );
  }, 30_000);
});
