import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  parseModelRef,
  formatModelRef,
  parseOpenChamberRouting,
  loadOpenChamberRoutingConfig,
  resolveSubagentRouting,
  resolveSkillMarkdown,
  buildAugmentedSubagentDescription,
  updateSubagentDescriptionCategories,
  buildAugmentedSubagentInputSchema,
  prepareSubagentPrompt,
  enrichSubagentArgs,
} from "../../src/tools/delegate-task.js";

describe("OpenChamber routing & augmented subagent module", () => {
  let tmpDir: string;
  let dataDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "oc-subagent-test-"));
    dataDir = path.join(tmpDir, "openchamber");
    fs.mkdirSync(dataDir, { recursive: true });
    const skillDir = path.join(tmpDir, ".agents", "skills", "frontend");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      "# Frontend Skill\nUse semantic HTML and design tokens.",
      "utf8"
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("parses valid model references, cleans empty variant hashes, and rejects openchamber/auto at the boundary", () => {
    expect(parseModelRef("openai/gpt-4o#high")).toEqual({
      providerID: "openai",
      modelID: "gpt-4o",
      variant: "high",
    });
    expect(parseModelRef("openai/gpt-4o###", "high")).toEqual({
      providerID: "openai",
      modelID: "gpt-4o",
      variant: "high",
    });
    expect(
      parseModelRef({ providerID: "openai", modelID: "gpt-4o#medium" }, "low")
    ).toEqual({
      providerID: "openai",
      modelID: "gpt-4o",
      variant: "medium",
    });
    expect(
      parseModelRef({ model: { providerID: "anthropic", modelID: "claude-sonnet-4-6" }, variant: "#medium" })
    ).toEqual({
      providerID: "anthropic",
      modelID: "claude-sonnet-4-6",
      variant: "medium",
    });
    expect(
      formatModelRef({ providerID: "openai", modelID: "gpt-4o-mini", variant: "low" })
    ).toBe("openai/gpt-4o-mini#low");

    expect(parseModelRef("openchamber/auto")).toBeNull();
    expect(parseModelRef({ providerID: "openchamber", modelID: "auto" }, "high")).toBeNull();
  });

  it("parses built-in and custom categories from routing.json while filtering disabled/deleted entries and honoring enabled: false", () => {
    const config = parseOpenChamberRouting(
      {
        enabled: true,
        fallback: "openai/gpt-4o-mini#low",
        categories: {
          trivial: { disabled: true },
          implement: {
            model: { providerID: "openai", modelID: "gpt-4o" },
            variant: "high",
            agent: "general",
          },
          "ui-polish": {
            builtin: false,
            name: "UI Polish",
            description: "Refine visual hierarchy, spacing, and design tokens.",
            model: { providerID: "openai", modelID: "gpt-4o-mini" },
            variant: "medium",
            agent: "general",
          },
          "deleted-cat": {
            deleted: true,
            name: "Deleted",
            description: "Should not appear",
          },
        },
      },
      {
        defaultModel: "openai/gpt-4o",
      }
    );

    const ids = config.categories.map((c) => c.id);
    expect(ids).toEqual(["research", "implement", "hard", "ui-polish"]);
    expect(config.fallback).toEqual({
      providerID: "openai",
      modelID: "gpt-4o-mini",
      variant: "low",
    });

    const uiPolish = config.categories.find((c) => c.id === "ui-polish");
    expect(uiPolish).toEqual({
      id: "ui-polish",
      builtin: false,
      name: "UI Polish",
      description: "Refine visual hierarchy, spacing, and design tokens.",
      model: { providerID: "openai", modelID: "gpt-4o-mini", variant: "medium" },
      agent: "general",
    });

    // When routing.json has enabled: false, categories are not advertised or used to override models
    const disabledConfig = parseOpenChamberRouting({
      enabled: false,
      fallback: "openai/gpt-4o-mini#low",
      categories: {
        implement: { model: { providerID: "openai", modelID: "gpt-4o" }, variant: "high" },
      },
    });
    expect(buildAugmentedSubagentDescription(disabledConfig)).not.toContain("Available routing categories:");
    expect(resolveSubagentRouting({ category: "implement" }, disabledConfig)).toEqual({});
    expect(resolveSubagentRouting({ agent: "oracle" }, disabledConfig)).toEqual({ agent: "oracle" });
  });

  it("falls back to settings.json model preferences when routing.json has no fallback model", () => {
    fs.writeFileSync(
      path.join(dataDir, "routing.json"),
      JSON.stringify({
        enabled: true,
        fallback: { model: { providerID: "openchamber", modelID: "auto" } },
        categories: {},
      }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(dataDir, "settings.json"),
      JSON.stringify({
        defaultModel: "openchamber/auto",
        favoriteModels: [{ providerID: "openai", modelID: "gpt-4o-mini" }],
      }),
      "utf8"
    );

    const loaded = loadOpenChamberRoutingConfig(dataDir);
    expect(loaded.fallback).toEqual({
      providerID: "openai",
      modelID: "gpt-4o-mini",
    });

    const decision = resolveSubagentRouting({ category: "research" }, loaded);
    expect(decision.model).toBe("openai/gpt-4o-mini");
    expect(decision.matchedCategory?.id).toBe("research");
  });

  it("matches categories by id, case-insensitive name, or specialist agent default", () => {
    const config = parseOpenChamberRouting({
      enabled: true,
      fallback: { model: { providerID: "openai", modelID: "gpt-4o-mini" }, variant: "low" },
      categories: {
        research: {
          model: { providerID: "openai", modelID: "gpt-4o-mini" },
          variant: "low",
        },
        hard: {
          model: { providerID: "openai", modelID: "gpt-4o" },
          variant: "high",
        },
        "ui-polish": {
          name: "UI Polish",
          description: "Visual component refinement",
          model: { providerID: "openai", modelID: "gpt-4o" },
          variant: "medium",
          agent: "general",
        },
      },
    });

    const byName = resolveSubagentRouting({ category: "ui polish" }, config);
    expect(byName.model).toBe("openai/gpt-4o#medium");
    expect(byName.agent).toBe("general");
    expect(byName.matchedCategory?.id).toBe("ui-polish");

    const exploreDefault = resolveSubagentRouting({ agent: "explore" }, config);
    expect(exploreDefault.model).toBe("openai/gpt-4o-mini#low");
    expect(exploreDefault.agent).toBe("explore");
    expect(exploreDefault.matchedCategory?.id).toBe("research");

    const oracleDefault = resolveSubagentRouting({ agent: "oracle" }, config);
    expect(oracleDefault.model).toBe("openai/gpt-4o#high");
    expect(oracleDefault.agent).toBe("oracle");
    expect(oracleDefault.matchedCategory?.id).toBe("hard");
  });

  it("builds augmented subagent description, refreshes categories while preserving Available subagents, and confines skill resolution to workspace skills directories", () => {
    const initialConfig = parseOpenChamberRouting({
      categories: {
        "custom-audit": {
          name: "Security Audit",
          description: "Check auth and boundary invariants.",
        },
      },
    });

    const baseDesc = buildAugmentedSubagentDescription(initialConfig);
    expect(baseDesc).toContain(
      "Background (default) launches it asynchronously and returns immediately; you are notified when it finishes."
    );
    expect(baseDesc).toContain(
      "- custom-audit (Security Audit): Check auth and boundary invariants."
    );

    const withHostSubagents = `${baseDesc}\n\nAvailable subagents:\n- explore: Fast codebase search\n- oracle: Deep reasoning`;

    const updatedConfig = parseOpenChamberRouting({
      categories: {
        "custom-audit": { disabled: true },
        "perf-check": {
          name: "Perf Check",
          description: "Profile latency bottlenecks.",
        },
      },
    });

    const refreshed = updateSubagentDescriptionCategories(withHostSubagents, updatedConfig);
    expect(refreshed).not.toContain("custom-audit");
    expect(refreshed).toContain("- perf-check (Perf Check): Profile latency bottlenecks.");
    expect(refreshed).toContain("Available subagents:\n- explore: Fast codebase search");

    // Path traversal attempts in resolveSkillMarkdown are rejected while valid skill resolves
    expect(resolveSkillMarkdown("../outside", tmpDir)).toBeNull();
    expect(resolveSkillMarkdown("a/b", tmpDir)).toBeNull();
    expect(resolveSkillMarkdown("frontend", tmpDir)).toContain("# Frontend Skill");

    const schema = buildAugmentedSubagentInputSchema();
    expect(schema.required).toEqual(["description", "prompt"]);
  });

  it("enriches subagent args idempotently and preserves specialist persona on sessionID resume", () => {
    fs.writeFileSync(
      path.join(dataDir, "routing.json"),
      JSON.stringify({
        enabled: true,
        categories: {
          implement: {
            model: { providerID: "openai", modelID: "gpt-4o" },
            variant: "high",
            agent: "general",
          },
        },
      }),
      "utf8"
    );

    const args: Record<string, unknown> = {
      category: "implement",
      skills: ["frontend", "nonexistent-skill"],
      description: "Build login form",
      prompt: "Create the login form component.",
    };

    enrichSubagentArgs(args, {
      workspaceRoot: tmpDir,
      openchamberDataDir: dataDir,
      backgroundFlipArmed: true,
    });

    expect(args.agent).toBe("general");
    expect(args.model).toBe("openai/gpt-4o#high");
    expect(args.background).toBe(true);
    expect("category" in args).toBe(false);
    expect("skills" in args).toBe(false);
    expect(args.prompt).toContain("[SUBAGENT NOTEPAD DIRECTIVE]");
    expect(args.prompt).toContain('<Category_Context name="implement" label="Implement">');
    expect(args.prompt).toContain("[SKILL: frontend]\n# Frontend Skill");

    const promptAfterFirstPass = args.prompt as string;
    enrichSubagentArgs(args, {
      workspaceRoot: tmpDir,
      openchamberDataDir: dataDir,
      backgroundFlipArmed: true,
    });
    expect(args.prompt).toBe(promptAfterFirstPass);

    // Resuming an existing child session via sessionID without agent does not overwrite agent to "general" or re-inject notepad directive
    const resumeArgs: Record<string, unknown> = {
      sessionID: "ses_existing_oracle",
      description: "Follow up on race condition",
      prompt: "Check line 42 as well.",
    };
    enrichSubagentArgs(resumeArgs, {
      workspaceRoot: tmpDir,
      openchamberDataDir: dataDir,
      backgroundFlipArmed: true,
    });
    expect(resumeArgs.agent).toBeUndefined();
    expect(resumeArgs.prompt).toBe("Check line 42 as well.");

    // prepareSubagentPrompt is idempotent when called directly twice
    const firstPrep = prepareSubagentPrompt("Task body", ["frontend"], tmpDir, {
      id: "implement",
      name: "Implement",
      description: "Ordinary engineering work",
    });
    const secondPrep = prepareSubagentPrompt(firstPrep.finalPrompt, ["frontend"], tmpDir, {
      id: "implement",
      name: "Implement",
      description: "Ordinary engineering work",
    });
    expect(secondPrep.finalPrompt).toBe(firstPrep.finalPrompt);
  });
});
