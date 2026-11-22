import { describe, it, expect } from "bun:test";
import { parseAgentMarkdown, loadBuiltinAgents, sanitizeFrontmatter } from "../../src/agents/loader.js";
import { setup } from "../../src/index.js";

describe("Agent Loader (`src/agents/loader.ts`)", () => {
  it("parses valid markdown frontmatter with YAML metadata", () => {
    const markdown = `---
name: CustomAgent
description: Test description
mode: primary
color: "#ff0000"
steps: 15
permissions:
  write: deny
  edit: deny
---
# Custom Agent Prompt
You are a custom agent.`;

    const agent = parseAgentMarkdown(markdown, "custom");
    expect(agent.id).toBe("custom");
    expect(agent.name).toBe("CustomAgent");
    expect(agent.description).toBe("Test description");
    expect(agent.mode).toBe("primary");
    expect(agent.hidden).toBe(false);
    expect(agent.color).toBe("#ff0000");
    expect(agent.steps).toBe(15);
    expect(agent.system).toBe("# Custom Agent Prompt\nYou are a custom agent.");
    expect(agent.permissions).toEqual([
      { action: "write", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
    ]);
  });

  it("handles frontmatter without explicit mode by defaulting to subagent", () => {
    const markdown = `---
name: Helper
---
Some helper instructions`;

    const agent = parseAgentMarkdown(markdown, "helper");
    expect(agent.mode).toBe("subagent");
    expect(agent.name).toBe("Helper");
    expect(agent.system).toBe("Some helper instructions");
  });

  it("sanitizes frontmatter with unquoted colons in values", () => {
    const markdown = `---
name: Colon:Agent
description: Path: /foo/bar:baz
---
Prompt body`;

    const sanitized = sanitizeFrontmatter(markdown);
    expect(sanitized).toContain("|-");
    const agent = parseAgentMarkdown(markdown, "colon");
    expect(agent.id).toBe("colon");
    expect(agent.system).toBe("Prompt body");
  });

  it("loads all 11 self-describing builtin agent markdown templates from templates/.agents", async () => {
    const agents = await loadBuiltinAgents();
    expect(agents.map((a) => a.id).sort()).toEqual([
      "analyst",
      "architect",
      "critic",
      "designer",
      "executor",
      "explore",
      "librarian",
      "orchestrator",
      "planner",
      "reviewer",
      "thermos-reviewer",
    ]);

    const orchestrator = agents.find((a) => a.id === "orchestrator");
    expect(orchestrator?.name).toBe("Orchestrator");
    expect(orchestrator?.mode).toBe("primary");
    expect(orchestrator?.hidden).toBe(false);
    expect(orchestrator?.system).toContain("Orchestrator — Lead Orchestration & Execution Agent");

    const planner = agents.find((a) => a.id === "planner");
    expect(planner?.name).toBe("Planner");
    expect(planner?.mode).toBe("primary");
    expect(planner?.hidden).toBe(false);
    expect(planner?.system).toContain("Planner — Strategic Planning & Specification Agent");

    const executor = agents.find((a) => a.id === "executor");
    expect(executor?.name).toBe("Executor");
    expect(executor?.mode).toBe("primary");
    expect(executor?.hidden).toBe(false);
    expect(executor?.system).toContain("Executor — Master Orchestration & Execution Driver");

    const thermosReviewer = agents.find((a) => a.id === "thermos-reviewer");
    expect(thermosReviewer?.name).toBe("Thermos Reviewer");
    expect(thermosReviewer?.mode).toBe("primary");
    expect(thermosReviewer?.model).toBe("google/gemini-4-carbon#high");
    expect(thermosReviewer?.permissions).toEqual([
      { action: "write", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
    ]);

    const explore = agents.find((a) => a.id === "explore");
    expect(explore?.mode).toBe("subagent");
    expect(explore?.permissions).toEqual([
      { action: "write", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
      { action: "append_note", resource: "*", effect: "allow" },
      { action: "read_notes", resource: "*", effect: "allow" },
    ]);

    for (const subId of ["librarian", "architect", "analyst", "critic", "reviewer"] as const) {
      const sub = agents.find((a) => a.id === subId);
      expect(sub?.mode).toBe("subagent");
      expect(sub?.permissions).toEqual([
        { action: "write", resource: "*", effect: "deny" },
        { action: "edit", resource: "*", effect: "deny" },
      ]);
    }

    const designer = agents.find((a) => a.id === "designer");
    expect(designer?.name).toBe("Designer");
    expect(designer?.mode).toBe("subagent");
    expect(designer?.permissions).toBeUndefined();

    for (const agent of agents) {
      expect(agent.system).not.toContain("{{section:");
      expect(agent.system).toContain("<reporting-integrity>");
      expect(agent.system).toContain("Maintain documentation integrity.");
    }
    expect(orchestrator?.system).toContain("DO NOTHING ELSE.");
    expect(executor?.system).toContain("DO NOTHING ELSE.");
    expect(architectPrompt(agents)).toContain("A `<user_request>` block is the user's own words");
  });
});

function architectPrompt(agents: Awaited<ReturnType<typeof loadBuiltinAgents>>): string {
  return agents.find((a) => a.id === "architect")?.system ?? "";
}

describe("Agent Registration in OpenCode v2 (`setup`)", () => {
  it("registers builtin agents via ctx.agent.transform in OpenCode v2 setup", async () => {
    const updatedAgents = new Map<string, any>();

    const mockEditor = {
      update: (id: string, fn: (draft: any) => void) => {
        const draft: any = { id, permissions: [] };
        fn(draft);
        updatedAgents.set(id, draft);
      },
    };

    const mockCtx: any = {
      location: { directory: process.cwd() },
      agent: {
        transform: async (callback: (editor: any) => void) => {
          callback(mockEditor);
        },
      },
    };

    await setup(mockCtx);

    expect(updatedAgents.get("orchestrator")?.mode).toBe("primary");
    expect(updatedAgents.get("orchestrator")?.name).toBe("Orchestrator");
    expect(updatedAgents.get("planner")?.mode).toBe("primary");
    expect(updatedAgents.get("planner")?.name).toBe("Planner");
    expect(updatedAgents.get("executor")?.mode).toBe("primary");
    expect(updatedAgents.get("executor")?.name).toBe("Executor");

    expect(updatedAgents.get("explore")?.mode).toBe("subagent");
    expect(updatedAgents.get("librarian")?.mode).toBe("subagent");
    expect(updatedAgents.get("architect")?.mode).toBe("subagent");
    expect(updatedAgents.get("analyst")?.mode).toBe("subagent");
    expect(updatedAgents.get("critic")?.mode).toBe("subagent");
    expect(updatedAgents.get("designer")?.mode).toBe("subagent");
    expect(updatedAgents.get("reviewer")?.mode).toBe("subagent");
    expect(updatedAgents.get("thermos-reviewer")?.mode).toBe("primary");
    expect(updatedAgents.get("thermos-reviewer")?.model).toEqual({
      providerID: "google",
      id: "gemini-4-carbon",
      variant: "high",
    });
  });

  it("appends append_note and read_notes allow rules after host wildcard deny rules", async () => {
    const updatedAgents = new Map<string, any>();

    const mockEditor = {
      update: (id: string, fn: (draft: any) => void) => {
        const draft: any =
          id === "explore"
            ? {
                id,
                permissions: [
                  { action: "*", resource: "*", effect: "deny" },
                  { action: "read", resource: "*", effect: "allow" },
                ],
              }
            : { id, permissions: [] };
        fn(draft);
        updatedAgents.set(id, draft);
      },
    };

    await setup({
      location: { directory: process.cwd() },
      agent: {
        transform: async (callback: (editor: any) => void) => {
          callback(mockEditor);
        },
      },
    } as any);

    expect(updatedAgents.get("explore")?.permissions).toEqual([
      { action: "*", resource: "*", effect: "deny" },
      { action: "read", resource: "*", effect: "allow" },
      { action: "write", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
      { action: "append_note", resource: "*", effect: "allow" },
      { action: "read_notes", resource: "*", effect: "allow" },
    ]);
    expect(updatedAgents.get("architect")?.permissions).toEqual([
      { action: "write", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
      { action: "append_note", resource: "*", effect: "allow" },
      { action: "read_notes", resource: "*", effect: "allow" },
    ]);
  });
});
