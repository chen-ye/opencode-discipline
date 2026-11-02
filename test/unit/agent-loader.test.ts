import { describe, it, expect } from "bun:test";
import { parseAgentMarkdown, loadBuiltinAgents, sanitizeFrontmatter } from "../../src/agents/loader";
import { setup, server } from "../../src/index";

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

  it("loads builtin agent markdown templates from templates/.agents", async () => {
    const agents = await loadBuiltinAgents();
    expect(agents.length).toBeGreaterThanOrEqual(8);

    const sisyphus = agents.find((a) => a.id === "sisyphus");
    expect(sisyphus).toBeDefined();
    expect(sisyphus?.name).toBe("Sisyphus");
    expect(sisyphus?.mode).toBe("primary");
    expect(sisyphus?.hidden).toBe(false);
    expect(sisyphus?.system).toContain("Sisyphus — Orchestrator & Execution Lead");

    const prometheus = agents.find((a) => a.id === "prometheus");
    expect(prometheus).toBeDefined();
    expect(prometheus?.name).toBe("Prometheus");
    expect(prometheus?.mode).toBe("primary");
    expect(prometheus?.hidden).toBe(false);
    expect(prometheus?.system).toContain("Prometheus — Strategic Planning");

    const explore = agents.find((a) => a.id === "explore");
    expect(explore).toBeDefined();
    expect(explore?.name).toBe("Explore");
    expect(explore?.mode).toBe("subagent");
    expect(explore?.permissions).toEqual([
      { action: "write", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
    ]);

    const oracle = agents.find((a) => a.id === "oracle");
    expect(oracle).toBeDefined();
    expect(oracle?.name).toBe("Oracle");
    expect(oracle?.mode).toBe("subagent");
    expect(oracle?.permissions).toEqual([
      { action: "write", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
    ]);

    const atlas = agents.find((a) => a.id === "atlas");
    expect(atlas).toBeDefined();
    expect(atlas?.name).toBe("Atlas");
    expect(atlas?.mode).toBe("primary");
    expect(atlas?.hidden).toBe(false);
    expect(atlas?.system).toContain("Atlas — Master Orchestration");

    const metis = agents.find((a) => a.id === "metis");
    expect(metis).toBeDefined();
    expect(metis?.name).toBe("Metis");
    expect(metis?.mode).toBe("subagent");
    expect(metis?.permissions).toEqual([
      { action: "write", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
    ]);

    const momus = agents.find((a) => a.id === "momus");
    expect(momus).toBeDefined();
    expect(momus?.name).toBe("Momus");
    expect(momus?.mode).toBe("subagent");
    expect(momus?.permissions).toEqual([
      { action: "write", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
    ]);

    const librarian = agents.find((a) => a.id === "librarian");
    expect(librarian).toBeDefined();
    expect(librarian?.name).toBe("Librarian");
    expect(librarian?.mode).toBe("subagent");
    expect(librarian?.permissions).toEqual([
      { action: "write", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
    ]);

    // Verify shared section template expansion across all builtin agents
    for (const agent of agents) {
      expect(agent.system).not.toContain("{{section:");
      expect(agent.system).toContain("<reporting-integrity>");
      expect(agent.system).toContain("Maintain documentation integrity.");
    }
    expect(sisyphus?.system).toContain("DO NOTHING ELSE.");
    expect(atlas?.system).toContain("DO NOTHING ELSE.");
    expect(oracle?.system).toContain("A `<user_request>` block is the user's own words");
  });
});

describe("Agent Registration in OpenCode 2 (`setup`) and OpenCode 1 (`server`)", () => {
  it("registers builtin agents via ctx.agent.transform in OpenCode 2 setup", async () => {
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

    expect(updatedAgents.has("sisyphus")).toBe(true);
    const sisyphus = updatedAgents.get("sisyphus");
    expect(sisyphus.mode).toBe("primary");
    expect(sisyphus.name).toBe("Sisyphus");
    expect(sisyphus.system).toContain("Sisyphus");

    expect(updatedAgents.has("prometheus")).toBe(true);
    const prometheus = updatedAgents.get("prometheus");
    expect(prometheus.mode).toBe("primary");
    expect(prometheus.name).toBe("Prometheus");

    expect(updatedAgents.has("explore")).toBe(true);
    const explore = updatedAgents.get("explore");
    expect(explore.mode).toBe("subagent");

    expect(updatedAgents.has("oracle")).toBe(true);
    const oracle = updatedAgents.get("oracle");
    expect(oracle.mode).toBe("subagent");

    expect(updatedAgents.has("atlas")).toBe(true);
    expect(updatedAgents.get("atlas").mode).toBe("primary");

    expect(updatedAgents.has("metis")).toBe(true);
    expect(updatedAgents.get("metis").mode).toBe("subagent");

    expect(updatedAgents.has("momus")).toBe(true);
    expect(updatedAgents.get("momus").mode).toBe("subagent");

    expect(updatedAgents.has("librarian")).toBe(true);
    expect(updatedAgents.get("librarian").mode).toBe("subagent");
  });

  it("registers builtin agents via config hook in OpenCode 1 server", async () => {
    const srv = await server({ directory: process.cwd() });
    expect(typeof srv.config).toBe("function");

    const configData: any = {};
    await srv.config(configData);

    expect(configData.agent).toBeDefined();
    expect(configData.agent.sisyphus).toBeDefined();
    expect(configData.agent.sisyphus.mode).toBe("primary");
    expect(configData.agent.sisyphus.name).toBe("Sisyphus");

    expect(configData.agent.prometheus).toBeDefined();
    expect(configData.agent.prometheus.mode).toBe("primary");
    expect(configData.agent.prometheus.name).toBe("Prometheus");

    expect(configData.agent.explore).toBeDefined();
    expect(configData.agent.explore.mode).toBe("subagent");

    expect(configData.agent.oracle).toBeDefined();
    expect(configData.agent.oracle.mode).toBe("subagent");

    expect(configData.agent.atlas).toBeDefined();
    expect(configData.agent.atlas.mode).toBe("primary");

    expect(configData.agent.metis).toBeDefined();
    expect(configData.agent.metis.mode).toBe("subagent");

    expect(configData.agent.momus).toBeDefined();
    expect(configData.agent.momus.mode).toBe("subagent");

    expect(configData.agent.librarian).toBeDefined();
    expect(configData.agent.librarian.mode).toBe("subagent");
  });
});
