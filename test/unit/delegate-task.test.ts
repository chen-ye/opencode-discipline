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
  updateSubagentDescriptionCategories,
  augmentSubagentInputSchema,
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
    expect(
      updateSubagentDescriptionCategories("Native header.\n\nAvailable subagents:\n- explore: Search", disabledConfig)
    ).toBe("Native header.\n\nAvailable subagents:\n- explore: Search");
    expect(resolveSubagentRouting({ category: "implement" }, disabledConfig)).toEqual({});
    expect(resolveSubagentRouting({ agent: "architect" }, disabledConfig)).toEqual({ agent: "architect" });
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

    const architectDefault = resolveSubagentRouting({ agent: "architect" }, config);
    expect(architectDefault.model).toBe("openai/gpt-4o#high");
    expect(architectDefault.agent).toBe("architect");
    expect(architectDefault.matchedCategory?.id).toBe("hard");

    // Designer and reviewer fall back to hard when visual-design / review custom categories are absent,
    // and resolve to those custom categories when present in routing.json.
    const designerFallback = resolveSubagentRouting({ agent: "designer" }, config);
    expect(designerFallback.model).toBe("openai/gpt-4o#high");
    expect(designerFallback.agent).toBe("designer");
    expect(designerFallback.matchedCategory?.id).toBe("hard");

    const customVisualAndReviewConfig = parseOpenChamberRouting({
      enabled: true,
      fallback: { model: { providerID: "openai", modelID: "gpt-4o-mini" }, variant: "low" },
      categories: {
        hard: { model: { providerID: "openai", modelID: "gpt-4o" }, variant: "high" },
        "visual-design": {
          name: "Visual Design",
          description: "UI and spatial design",
          model: { providerID: "google", modelID: "gemini-4-carbon" },
          variant: "high",
          agent: "designer",
        },
        review: {
          name: "Review",
          description: "Thorough code review",
          model: { providerID: "google", modelID: "gemini-4-carbon" },
          variant: "high",
          agent: "reviewer",
        },
      },
    });
    const designerCustom = resolveSubagentRouting({ agent: "designer" }, customVisualAndReviewConfig);
    expect(designerCustom.model).toBe("google/gemini-4-carbon#high");
    expect(designerCustom.matchedCategory?.id).toBe("visual-design");

    const reviewerCustom = resolveSubagentRouting({ agent: "reviewer" }, customVisualAndReviewConfig);
    expect(reviewerCustom.model).toBe("google/gemini-4-carbon#high");
    expect(reviewerCustom.matchedCategory?.id).toBe("review");
  });

  it("builds augmented subagent description, refreshes categories while preserving Available subagents, and rejects path traversal in skill resolution", () => {
    const initialConfig = parseOpenChamberRouting({
      categories: {
        "custom-audit": {
          name: "Security Audit",
          description: "Check auth and boundary invariants.",
        },
      },
    });

    const hostDescription =
      "Spawns an agent in a child session.\n\nAvailable subagents:\n- explore: Fast codebase search\n- architect: Deep reasoning";
    const baseDesc = updateSubagentDescriptionCategories(hostDescription, initialConfig);
    expect(baseDesc).toContain("Spawns an agent in a child session.");
    expect(baseDesc).toContain(
      "- custom-audit (Security Audit): Check auth and boundary invariants."
    );
    expect(baseDesc).toContain("Available subagents:\n- explore: Fast codebase search");

    const updatedConfig = parseOpenChamberRouting({
      categories: {
        "custom-audit": { disabled: true },
        "perf-check": {
          name: "Perf Check",
          description: "Profile latency bottlenecks.",
        },
      },
    });

    const refreshed = updateSubagentDescriptionCategories(baseDesc, updatedConfig);
    expect(refreshed).toContain("Spawns an agent in a child session.");
    expect(refreshed).not.toContain("custom-audit");
    expect(refreshed).toContain("- perf-check (Perf Check): Profile latency bottlenecks.");
    expect(refreshed).toContain("Available subagents:\n- explore: Fast codebase search");
    expect(refreshed.match(/Available routing categories:/g)).toHaveLength(1);

    // Headerless Available subagents descriptions stay idempotent across repeated refreshes
    const headerlessOnce = updateSubagentDescriptionCategories(
      "\n\nAvailable subagents:\n- explore: Fast codebase search",
      initialConfig
    );
    const headerlessTwice = updateSubagentDescriptionCategories(headerlessOnce, updatedConfig);
    expect(headerlessTwice).toMatch(
      /^Available routing categories:[\s\S]*\n\nAvailable subagents:\n- explore: Fast codebase search$/
    );
    expect(headerlessTwice).not.toContain("custom-audit");
    expect(headerlessTwice).toContain("- perf-check (Perf Check): Profile latency bottlenecks.");

    // Path traversal attempts in resolveSkillMarkdown are rejected while valid skill resolves
    expect(resolveSkillMarkdown("../outside", tmpDir)).toBeNull();
    expect(resolveSkillMarkdown("a/b", tmpDir)).toBeNull();
    expect(resolveSkillMarkdown("frontend", tmpDir)).toContain("# Frontend Skill");

    // Merging into a host JSON schema preserves extra host fields, adds model fallback, drops agent from required, and excludes background/wait_ms_before_async
    const mergedSchema = augmentSubagentInputSchema({
      type: "object",
      properties: {
        agent: { type: "string", description: "Specialized agent." },
        description: { type: "string" },
        prompt: { type: "string" },
        hostExtra: { type: "string" },
      },
      required: ["agent", "description", "prompt"],
    }) as { properties: Record<string, unknown>; required: string[] };
    expect(mergedSchema.required).toEqual(["description", "prompt"]);
    expect("hostExtra" in mergedSchema.properties).toBe(true);
    expect("category" in mergedSchema.properties).toBe(true);
    expect("skills" in mergedSchema.properties).toBe(true);
    expect("model" in mergedSchema.properties).toBe(true);
    expect("background" in mergedSchema.properties).toBe(false);
    expect("wait_ms_before_async" in mergedSchema.properties).toBe(false);

    // Merging via callable StandardJSONSchema (~standard.jsonSchema.input) also works cleanly
    const callableStandardSchema = Object.assign(() => {}, {
      "~standard": {
        jsonSchema: {
          input: () => ({
            type: "object",
            properties: {
              agent: { type: "string" },
              description: { type: "string" },
              prompt: { type: "string" },
            },
            required: ["agent", "description", "prompt"],
          }),
        },
      },
    });
    const standardSchema = augmentSubagentInputSchema(callableStandardSchema) as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(standardSchema.required).toEqual(["description", "prompt"]);
    expect("category" in standardSchema.properties).toBe(true);
    expect("model" in standardSchema.properties).toBe(true);
    expect("background" in standardSchema.properties).toBe(false);

    // Opaque non-Standard schema objects and throwing StandardJSONSchema adapters fall back cleanly
    const opaqueSchema = augmentSubagentInputSchema({ ast: { _tag: "Struct" } }) as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(opaqueSchema.required).toEqual(["description", "prompt"]);
    expect("category" in opaqueSchema.properties).toBe(true);
    expect("background" in opaqueSchema.properties).toBe(false);

    const throwingStandardSchema = augmentSubagentInputSchema({
      "~standard": {
        jsonSchema: {
          input: () => {
            throw new Error("boom");
          },
        },
      },
    }) as { properties: Record<string, unknown>; required: string[] };
    expect(throwingStandardSchema.required).toEqual(["description", "prompt"]);
    expect("background" in throwingStandardSchema.properties).toBe(false);
    expect("wait_ms_before_async" in throwingStandardSchema.properties).toBe(false);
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
    });

    expect(args.agent).toBe("general");
    expect(args.model).toBe("openai/gpt-4o#high");
    expect("background" in args).toBe(false);
    expect("category" in args).toBe(false);
    expect("skills" in args).toBe(false);
    expect(args.prompt).toContain("[SUBAGENT CONTRACT]");
    expect(args.prompt).toContain("append_note");
    expect(args.prompt).not.toContain("[SUBAGENT NOTEPAD DIRECTIVE]");
    expect(args.prompt).not.toContain(".omo/notepads/learnings.md");
    expect(args.prompt).toContain('<Category_Context name="implement" label="Implement">');
    expect(args.prompt).toContain("[SKILL: frontend]\n# Frontend Skill");

    const promptAfterFirstPass = args.prompt as string;
    enrichSubagentArgs(args, {
      workspaceRoot: tmpDir,
      openchamberDataDir: dataDir,
    });
    expect(args.prompt).toBe(promptAfterFirstPass);

    // Resuming an existing child session via sessionID without agent does not overwrite agent to "general" or re-inject contract directive
    const resumeArgs: Record<string, unknown> = {
      sessionID: "ses_existing_architect",
      description: "Follow up on race condition",
      prompt: "Check line 42 as well.",
    };
    enrichSubagentArgs(resumeArgs, {
      workspaceRoot: tmpDir,
      openchamberDataDir: dataDir,
    });
    expect(resumeArgs.agent).toBeUndefined();
    expect(resumeArgs.prompt).toBe("Check line 42 as well.");

    // prepareSubagentPrompt is idempotent even when called incrementally with new Category_Context / skills,
    // supports arg-5 suppression, and keeps legacyNotepadDirective mutually exclusive
    const baseOnly = prepareSubagentPrompt("Task body", [], tmpDir);
    const secondIncremental = prepareSubagentPrompt(baseOnly.finalPrompt, ["frontend"], tmpDir, {
      id: "implement",
      name: "Implement",
      description: "Ordinary engineering work",
    });
    expect(secondIncremental.finalPrompt.match(/\[SUBAGENT CONTRACT\]/g)).toHaveLength(1);
    expect(secondIncremental.finalPrompt.match(/<reporting-integrity>/g)).toHaveLength(1);

    const suppressed = prepareSubagentPrompt("Task body", [], tmpDir, undefined, false);
    expect(suppressed.finalPrompt).toBe("Task body");

    const legacy = prepareSubagentPrompt("Task body", [], tmpDir, undefined, true, {
      legacyNotepadDirective: true,
    });
    expect(legacy.finalPrompt).toContain("[SUBAGENT NOTEPAD DIRECTIVE]");
    expect(legacy.finalPrompt).not.toContain("[SUBAGENT CONTRACT]");
  });

  it("resolves global and symlinked skills in OpenCode v2 precedence order and supports root .md skills", () => {
    const fakeHome = path.join(tmpDir, "fake-home");
    const fakeOpencodeConfig = path.join(fakeHome, ".config", "opencode");
    const externalStore = path.join(tmpDir, "external-gemini-skills");
    const workspaceRoot = path.join(tmpDir, "repo", "packages", "web");
    fs.mkdirSync(workspaceRoot, { recursive: true });

    // Symlinked global skills chain: ~/.config/opencode/skills -> ~/.agents/skills -> externalStore
    const externalThermosDir = path.join(externalStore, "thermo-nuclear-review");
    fs.mkdirSync(externalThermosDir, { recursive: true });
    fs.writeFileSync(
      path.join(externalThermosDir, "SKILL.md"),
      "# Thermo Nuclear Review\nGlobal symlinked rubric.",
      "utf8"
    );
    fs.writeFileSync(
      path.join(externalStore, "flat-global.md"),
      "# Flat Global Skill\nRoot markdown skill.",
      "utf8"
    );

    fs.mkdirSync(path.join(fakeHome, ".agents"), { recursive: true });
    fs.symlinkSync(externalStore, path.join(fakeHome, ".agents", "skills"));
    fs.mkdirSync(fakeOpencodeConfig, { recursive: true });
    fs.symlinkSync(path.join(fakeHome, ".agents", "skills"), path.join(fakeOpencodeConfig, "skills"));

    // Claude global fallback (lowest precedence, gated by claudeSkillsEnabled / OPENCODE_DISABLE_CLAUDE_CODE*)
    const claudeSkillDir = path.join(fakeHome, ".claude", "skills", "claude-only");
    fs.mkdirSync(claudeSkillDir, { recursive: true });
    fs.writeFileSync(path.join(claudeSkillDir, "SKILL.md"), "# Claude Fallback Skill", "utf8");

    // ~/.agents/skills remains active even when Claude compatibility is disabled
    const agentsOnlyDir = path.join(externalStore, "agents-global-only");
    fs.mkdirSync(agentsOnlyDir, { recursive: true });
    fs.writeFileSync(path.join(agentsOnlyDir, "SKILL.md"), "# Agents Global Skill", "utf8");

    const skillOpts = {
      homeDir: fakeHome,
      opencodeConfigDir: fakeOpencodeConfig,
      claudeSkillsEnabled: true,
      projectSkillsEnabled: true,
    };

    expect(resolveSkillMarkdown("thermo-nuclear-review", workspaceRoot, skillOpts)).toBe(
      "# Thermo Nuclear Review\nGlobal symlinked rubric."
    );
    expect(resolveSkillMarkdown("flat-global", workspaceRoot, skillOpts)).toBe(
      "# Flat Global Skill\nRoot markdown skill."
    );
    expect(resolveSkillMarkdown("claude-only", workspaceRoot, skillOpts)).toBe("# Claude Fallback Skill");
    expect(
      resolveSkillMarkdown("claude-only", workspaceRoot, { ...skillOpts, claudeSkillsEnabled: false })
    ).toBeNull();
    expect(
      resolveSkillMarkdown("agents-global-only", workspaceRoot, { ...skillOpts, claudeSkillsEnabled: false })
    ).toBe("# Agents Global Skill");

    // Precedence check: ancestor/workspace .agents/skills is overridden by global .config/opencode/skills,
    // while workspace/ancestor .opencode/skills overrides global .config/opencode/skills.
    const repoRoot = path.join(tmpDir, "repo");
    const repoAgentsOverride = path.join(repoRoot, ".agents", "skills", "thermo-nuclear-review");
    fs.mkdirSync(repoAgentsOverride, { recursive: true });
    fs.writeFileSync(path.join(repoAgentsOverride, "SKILL.md"), "# Repo .agents version", "utf8");
    expect(resolveSkillMarkdown("thermo-nuclear-review", workspaceRoot, skillOpts)).toBe(
      "# Thermo Nuclear Review\nGlobal symlinked rubric."
    );

    const repoOpencodeOverride = path.join(repoRoot, ".opencode", "skills", "thermo-nuclear-review");
    fs.mkdirSync(repoOpencodeOverride, { recursive: true });
    fs.writeFileSync(path.join(repoOpencodeOverride, "SKILL.md"), "# Repo .opencode override", "utf8");
    expect(resolveSkillMarkdown("thermo-nuclear-review", workspaceRoot, skillOpts)).toBe(
      "# Repo .opencode override"
    );

    const pkgOpencodeOverride = path.join(workspaceRoot, ".opencode", "skills", "thermo-nuclear-review");
    fs.mkdirSync(pkgOpencodeOverride, { recursive: true });
    fs.writeFileSync(path.join(pkgOpencodeOverride, "SKILL.md"), "# Package .opencode override", "utf8");
    expect(resolveSkillMarkdown("thermo-nuclear-review", workspaceRoot, skillOpts)).toBe(
      "# Package .opencode override"
    );

    // Blank/whitespace sessionID is normalized away so new calls still default agent to "general"
    const blankSessionArgs: Record<string, unknown> = {
      sessionID: "   ",
      description: "Blank session",
      prompt: "Run task.",
    };
    enrichSubagentArgs(blankSessionArgs, {
      workspaceRoot: tmpDir,
      openchamberDataDir: dataDir,
    });
    expect("sessionID" in blankSessionArgs).toBe(false);
    expect(blankSessionArgs.agent).toBe("general");

    // enrichSubagentArgs forwards homeDir/opencodeConfigDir and injects global skills even under OPENCODE_DISABLE_CLAUDE_CODE
    const args: Record<string, unknown> = {
      agent: "architect",
      skills: ["agents-global-only"],
      description: "Run review",
      prompt: "Audit diff.",
      hostExtra: "keep",
    };
    enrichSubagentArgs(args, {
      workspaceRoot,
      openchamberDataDir: dataDir,
      homeDir: fakeHome,
      opencodeConfigDir: fakeOpencodeConfig,
    });
    expect(args.prompt).toContain("[SKILL: agents-global-only]\n# Agents Global Skill");
    expect(args.hostExtra).toBe("keep");
  });
});
