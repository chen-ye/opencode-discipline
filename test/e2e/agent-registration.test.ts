import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { createRealOpenCodeHarness, RealOpenCodeHarness } from "../harness/real-harness";

describe("Agent Registration Black-Box E2E Tests", () => {
  let harness: RealOpenCodeHarness;

  beforeEach(async () => {
    harness = await createRealOpenCodeHarness();
  });

  afterEach(async () => {
    await harness.dispose();
  });

  it("Test 1: Orchestrator is registered as primary agent and injects its orchestrator system prompt into live session", async () => {
    const session = await harness.createSession({
      agent: "orchestrator",
      title: "Orchestrator E2E Session",
    });
    expect(session).toBeDefined();
    expect(session.id).toBeDefined();

    harness.mockProvider.enqueueText("Acknowledged task orchestration request");
    await harness.promptSession(session.id, "Coordinate the implementation of the new feature");

    await fetch(`${harness.url}/api/experimental/session/${session.id}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    const requests = harness.mockProvider.getRecordedRequests();
    expect(requests.length).toBeGreaterThan(0);

    const lastRequest = requests[requests.length - 1];
    const messages = (lastRequest.body as any)?.messages || [];
    const systemMessage = messages.find((m: any) => m.role === "system");

    expect(systemMessage).toBeDefined();
    expect(systemMessage.content).toContain("Orchestrator — Lead Orchestration & Execution Agent");
    expect(systemMessage.content).toContain("Intent Gate");
    expect(systemMessage.content).toContain("6-section `subagent` prompt contract");
  }, 30_000);

  it("Test 2: Planner is registered as primary agent and injects its strategic planning prompt into live session", async () => {
    const session = await harness.createSession({
      agent: "planner",
      title: "Planner E2E Session",
    });
    expect(session).toBeDefined();
    expect(session.id).toBeDefined();

    harness.mockProvider.enqueueText("Formulating decision-complete specification");
    await harness.promptSession(session.id, "Plan the architecture for the database migration");

    await fetch(`${harness.url}/api/experimental/session/${session.id}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    const requests = harness.mockProvider.getRecordedRequests();
    expect(requests.length).toBeGreaterThan(0);

    const lastRequest = requests[requests.length - 1];
    const messages = (lastRequest.body as any)?.messages || [];
    const systemMessage = messages.find((m: any) => m.role === "system");

    expect(systemMessage).toBeDefined();
    expect(systemMessage.content).toContain("Planner — Strategic Planning & Specification Agent");
    expect(systemMessage.content).toContain("The Markdown-Only Invariant");
  }, 30_000);

  it("Test 3: Explore and Architect subagents are registered with their respective specialist prompts", async () => {
    // 1. Explore subagent session
    const exploreSession = await harness.createSession({
      agent: "explore",
      title: "Explore Subagent E2E",
    });
    expect(exploreSession).toBeDefined();

    harness.mockProvider.enqueueText("Found relevant files");
    await harness.promptSession(exploreSession.id, "Find all authentication middleware files");

    await fetch(`${harness.url}/api/experimental/session/${exploreSession.id}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    const exploreRequests = harness.mockProvider.getRecordedRequests();
    expect(exploreRequests.length).toBeGreaterThan(0);

    const exploreSys = (exploreRequests[exploreRequests.length - 1].body as any)?.messages?.find(
      (m: any) => m.role === "system"
    );
    expect(exploreSys).toBeDefined();
    expect(exploreSys.content).toContain("Explore — Codebase Search & Reconnaissance Agent");

    // Verify built-in read-only explore permissions remain intact with empty global permissions
    const readOnlyHarness = await createRealOpenCodeHarness({
      opencodeConfig: { permission: {} },
    });
    try {
      const roExploreSession = await readOnlyHarness.createSession({
        agent: "explore",
        title: "Explore Read-Only E2E",
      });
      readOnlyHarness.mockProvider.enqueueText("Read-only confirmed");
      await readOnlyHarness.promptSession(roExploreSession.id, "Find middleware files");
      await fetch(`${readOnlyHarness.url}/api/experimental/session/${roExploreSession.id}/wait`, {
        method: "POST",
        headers: { Authorization: readOnlyHarness.authHeader },
      });
      const roReqs = readOnlyHarness.mockProvider.getRecordedRequests();
      expect(roReqs.length).toBeGreaterThan(0);
      const roTools = ((roReqs[roReqs.length - 1].body as { tools?: Array<{ name?: string; function?: { name?: string } }> }).tools ?? []).map(
        (t) => t.function?.name ?? t.name
      );
      expect(roTools).not.toContain("write");
      expect(roTools).not.toContain("edit");
    } finally {
      await readOnlyHarness.dispose();
    }

    // 2. Architect subagent session
    const architectSession = await harness.createSession({
      agent: "architect",
      title: "Architect Subagent E2E",
    });
    expect(architectSession).toBeDefined();

    harness.mockProvider.enqueueText("Analysis of architectural tradeoffs complete");
    await harness.promptSession(architectSession.id, "Analyze the race condition in the state machine");

    await fetch(`${harness.url}/api/experimental/session/${architectSession.id}/wait`, {
      method: "POST",
      headers: { Authorization: harness.authHeader },
    });

    const allRequests = harness.mockProvider.getRecordedRequests();
    const architectSys = (allRequests[allRequests.length - 1].body as any)?.messages?.find(
      (m: any) => m.role === "system"
    );
    expect(architectSys).toBeDefined();
    expect(architectSys.content).toContain("Architect — Deep Reasoning & Architecture Consultation Agent");
  }, 30_000);

  it("Test 4: Native subagent call resolves custom and built-in categories from OpenChamber routing.json on the primary pathway", async () => {
    const routedHarness = await createRealOpenCodeHarness({
      openchamberRouting: {
        enabled: true,
        fallback: {
          model: { providerID: "openai", modelID: "gpt-4o-mini" },
          variant: "low",
        },
        categories: {
          implement: {
            model: { providerID: "openai", modelID: "gpt-4o" },
            variant: "high",
            agent: "general",
          },
          "ui-polish": {
            builtin: false,
            name: "UI Polish",
            description: "Apply design tokens and verify layout spacing.",
            model: { providerID: "openai", modelID: "gpt-4o-mini" },
            variant: "low",
            agent: "general",
          },
        },
      },
    });

    try {
      const parentSession = await routedHarness.createSession({
        agent: "orchestrator",
        title: "Subagent Routing E2E",
      });

      routedHarness.mockProvider.enqueueToolCall("subagent", {
        category: "ui-polish",
        description: "Polish login button",
        prompt: "Update the login button spacing.",
      });
      routedHarness.mockProvider.enqueueText("Child subagent finished UI polish.");
      routedHarness.mockProvider.enqueueText("Parent verified UI polish.");

      await routedHarness.promptSession(parentSession.id, "Delegate login button polish");
      await fetch(`${routedHarness.url}/api/experimental/session/${parentSession.id}/wait`, {
        method: "POST",
        headers: { Authorization: routedHarness.authHeader },
      });

      const recorded = routedHarness.mockProvider.getRecordedRequests();
      expect(recorded.length).toBeGreaterThanOrEqual(2);

      // Verify parent tool catalog exposed the augmented subagent description & custom category
      const parentReqBody = recorded[0]!.body as any;
      const subagentToolDef = (parentReqBody?.tools || []).find(
        (t: any) => (t.function?.name || t.name) === "subagent"
      );
      const subagentDesc = subagentToolDef?.function?.description || subagentToolDef?.description || "";
      expect(subagentDesc).toContain(
        "- ui-polish (UI Polish): Apply design tokens and verify layout spacing."
      );

      // Verify child session request received the routed model (gpt-4o-mini), <Category_Context>, and subagent contract
      const childReq = recorded.find((r) => {
        const msgs = ((r.body as any)?.messages || []) as Array<{ content?: unknown }>;
        return msgs.some(
          (m) =>
            typeof m.content === "string" &&
            m.content.includes('<Category_Context name="ui-polish" label="UI Polish">')
        );
      });
      expect(childReq).toBeDefined();
      expect((childReq!.body as any)?.model).toBe("gpt-4o-mini");
      const childUserMsg = ((childReq!.body as any)?.messages || []).find(
        (m: any) => m.role === "user"
      );
      expect(childUserMsg?.content).toContain("[SUBAGENT CONTRACT]");
      expect(childUserMsg?.content).not.toContain("[SUBAGENT NOTEPAD DIRECTIVE]");
      expect(childUserMsg?.content).toContain("Apply design tokens and verify layout spacing.");
    } finally {
      await routedHarness.dispose();
    }
  }, 40_000);
});
