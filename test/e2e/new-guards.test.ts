import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "fs";
import * as path from "path";
import { createRealOpenCodeHarness, RealOpenCodeHarness } from "../harness/real-harness";
import { transformCommand } from "../../src/guards/bash-guard";
import { GuardViolationError } from "../../src/types";

describe("Surviving Guards Black-Box & Harness Integration", () => {
  let harness: RealOpenCodeHarness;

  beforeEach(async () => {
    harness = await createRealOpenCodeHarness();
  });

  afterEach(async () => {
    await harness.dispose();
  });

  it("Test 1 (Black-Box E2E): writeGuard rejects stale write after external disk modification", async () => {
    const filePath = path.join(harness.workspaceDir, "stale.txt");
    fs.writeFileSync(filePath, "initial", "utf8");

    const session = await harness.createSession({ title: "Write Guard Staleness E2E" });
    const sessionID = session.id || session.data?.id;

    // Turn 1: Read file so snapshot { mtimeMs, size } is recorded
    harness.mockProvider.enqueueToolCall("read", { path: "stale.txt" });
    harness.mockProvider.enqueueText("Read complete");
    await harness.promptSession(sessionID, "Read stale.txt");
    await fetch(`${harness.url}/api/experimental/session/${sessionID}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    // External modification changes both size and mtimeMs
    fs.writeFileSync(filePath, "externally modified content", "utf8");
    const futureTime = new Date(Date.now() + 5000);
    fs.utimesSync(filePath, futureTime, futureTime);

    // Turn 2: Attempt write with stale snapshot
    harness.mockProvider.enqueueToolCall("write", {
      path: "stale.txt",
      content: "blind overwrite",
    });
    harness.mockProvider.enqueueText("Write attempt finished");
    await harness.promptSession(sessionID, "Write stale.txt");
    await fetch(`${harness.url}/api/experimental/session/${sessionID}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    const messages = await harness.getSessionMessages(sessionID);
    const toolCalls = messages
      .filter((m: any) => m.type === "assistant" && Array.isArray(m.content))
      .flatMap((m: any) => m.content)
      .filter((c: any) => c.type === "tool");

    const writeTool = toolCalls.find((c: any) => c.name === "write");
    expect(writeTool).toBeDefined();
    expect(JSON.stringify(writeTool.state)).toContain("File changed since your last Read");
    expect(fs.readFileSync(filePath, "utf8")).toBe("externally modified content");
  }, 30_000);

  it("Test 2 (Black-Box E2E): bashGuard blocks destructive rm through env -u wrapper and rewrites prefixed grep", async () => {
    // Verify transformCommand handles env -u and GREP_COLOR=1 prefixes
    expect(() => transformCommand("env -u FOO rm temp.txt")).toThrow(GuardViolationError);
    expect(() => transformCommand("env -u FOO rm temp.txt")).toThrow("Use 'trash-put' instead of 'rm'.");
    expect(transformCommand("GREP_COLOR=1 grep pattern file.txt")).toEqual({
      command: "GREP_COLOR=1 ugrep pattern file.txt",
      modified: true,
    });

    const targetPath = path.join(harness.workspaceDir, "do-not-delete.txt");
    fs.writeFileSync(targetPath, "keep me", "utf8");

    const session = await harness.createSession({ title: "Bash Guard E2E" });
    const sessionID = session.id || session.data?.id;

    harness.mockProvider.enqueueToolCall("shell", {
      command: "env -u FOO rm do-not-delete.txt",
    });
    harness.mockProvider.enqueueText("Blocked as expected");

    await harness.promptSession(sessionID, "Delete do-not-delete.txt");
    await fetch(`${harness.url}/api/experimental/session/${sessionID}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    const messages = await harness.getSessionMessages(sessionID);
    const toolCalls = messages
      .filter((m: any) => m.type === "assistant" && Array.isArray(m.content))
      .flatMap((m: any) => m.content)
      .filter((c: any) => c.type === "tool");

    const shellTool = toolCalls.find((c: any) => c.name === "shell");
    expect(shellTool).toBeDefined();
    expect(JSON.stringify(shellTool.state)).toContain("Use 'trash-put' instead of 'rm'.");
    expect(fs.existsSync(targetPath)).toBe(true);
  }, 30_000);

  it("Test 3: Live server session end-to-end integration with harness client", async () => {
    const session = await harness.createSession({ title: "Surviving Guards E2E Session" });
    expect(session).toBeDefined();

    harness.mockProvider.enqueueText("Acknowledged. All guards operational.");
    const res = await harness.promptSession(session.id || session.data?.id, "Status check");
    expect(res).toBeDefined();
  }, 30_000);

  it("Test 4: Executor same-session switchModel escalation and return_to_executor works mid-turn against real OpenCode server", async () => {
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
});
