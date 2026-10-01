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

  it("Test 3 (Black-Box E2E): Output truncator caps tool output at 50KB limit in live session", async () => {
    const largeFilePath = path.join(harness.workspaceDir, "large-output.txt");
    const largeText = ("x".repeat(100) + "\n").repeat(650);
    fs.writeFileSync(largeFilePath, largeText, "utf8");

    const session = await harness.createSession({ title: "Output Truncator E2E" });
    const sessionID = session.id;

    harness.mockProvider.enqueueToolCall("read", { path: "large-output.txt" });
    harness.mockProvider.enqueueText("File read finished");

    await harness.promptSession(sessionID, "Read large-output.txt");
    await fetch(`${harness.url}/api/experimental/session/${sessionID}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    const messages = await harness.getSessionMessages(sessionID);
    const toolCalls = messages
      .filter((m: any) => m.type === "assistant" && Array.isArray(m.content))
      .flatMap((m: any) => m.content)
      .filter((c: any) => c.type === "tool");

    const readTool = toolCalls.find((c: any) => c.name === "read");
    expect(readTool).toBeDefined();

    const output = JSON.stringify(readTool.state);
    expect(output).toContain("[Output truncated by guardrail:");
  }, 30_000);

  it("Test 4 (Black-Box E2E): Server restricts Prometheus agent from modifying non-markdown files", async () => {
    const session = await harness.createSession({ title: "Prometheus Guard E2E", agent: "prometheus" });
    const sessionID = session.id;

    harness.mockProvider.enqueueToolCall("write", {
      path: "src/critical.ts",
      content: "console.log('injected');",
    });
    harness.mockProvider.enqueueText("Done");

    await harness.promptSession(sessionID, "Write code", { agent: "prometheus" });
    await fetch(`${harness.url}/api/experimental/session/${sessionID}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    // Verify file was never created on disk
    expect(fs.existsSync(path.join(harness.workspaceDir, "src", "critical.ts"))).toBe(false);
  }, 30_000);
});
