import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { createDelegateTaskTool, DEFAULT_CATEGORY_MODELS } from "../../src/tools/delegate-task";

describe("delegate_task tool", () => {
  const tmpDir = path.join(process.cwd(), ".test-tmp-skills");

  beforeEach(() => {
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    fs.mkdirSync(path.join(tmpDir, ".agents", "skills", "frontend"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".agents", "skills", "frontend", "SKILL.md"),
      "Frontend styling rules and guidelines."
    );
  });

  afterEach(() => {
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("calls delegate_task with category quick and skill [frontend], expecting mapped model and combined prompt containing skill content", async () => {
    const tool = createDelegateTaskTool({ workspaceRoot: tmpDir });
    const res = await tool.execute({
      category: "quick",
      prompt: "Build a button component",
      skills: ["frontend"],
    });

    expect(res.category).toBe("quick");
    expect(res.model).toBe(DEFAULT_CATEGORY_MODELS.quick);
    expect(res.skillsApplied).toEqual(["frontend"]);
    expect(res.prompt).toContain("[SKILL: frontend]");
    expect(res.prompt).toContain("Frontend styling rules and guidelines.");
    expect(res.prompt).toContain("Build a button component");
  });

  it("calls delegate_task with non-existent skill, expecting graceful fallback (skill omitted, task continues without error)", async () => {
    const tool = createDelegateTaskTool({ workspaceRoot: tmpDir });
    const res = await tool.execute({
      category: "deep",
      prompt: "Refactor database queries",
      skills: ["non-existent-skill"],
    });

    expect(res.category).toBe("deep");
    expect(res.model).toBe(DEFAULT_CATEGORY_MODELS.deep);
    expect(res.skillsApplied).toEqual([]);
    expect(res.prompt).toContain("Refactor database queries");
    expect(res.prompt).toContain("[SUBAGENT NOTEPAD DIRECTIVE]");
  });

  it("verifies category mapping override via options", async () => {
    const customModels = {
      ...DEFAULT_CATEGORY_MODELS,
      quick: "custom/fast-model",
    };
    const tool = createDelegateTaskTool({
      workspaceRoot: tmpDir,
      categoryModels: customModels,
    });
    const res = await tool.execute({
      category: "quick",
      prompt: "Quick fix",
    });

    expect(res.model).toBe("custom/fast-model");
  });

  it("delegates to a specific subagent_type (e.g. metis, momus, librarian, oracle)", async () => {
    let capturedSessionPayload: any = null;
    const mockClient = {
      createSession: async (payload: any) => {
        capturedSessionPayload = payload;
        return {
          id: "ses_subagent_123",
          prompt: async (text: string) => `Processed by ${payload.agent}: ${text.slice(0, 20)}`,
        };
      },
    };

    const tool = createDelegateTaskTool({
      workspaceRoot: tmpDir,
      client: mockClient,
    });

    const res = await tool.execute({
      subagent_type: "metis",
      prompt: "Identify hidden ambiguities in the auth plan",
    });

    expect(res.subagent_type).toBe("metis");
    expect(res.sessionId).toBe("ses_subagent_123");
    expect(res.continueWith).toContain('subagent_type="metis"');
    expect(res.continueWith).toContain("ses_subagent_123");
    expect(capturedSessionPayload).toBeDefined();
    expect(capturedSessionPayload.agent).toBe("metis");
    expect(res.result).toContain("Processed by metis");
  });

  it("delegates to librarian for external reference grep", async () => {
    const tool = createDelegateTaskTool({ workspaceRoot: tmpDir });
    const res = await tool.execute({
      subagent_type: "librarian",
      prompt: "Find React 19 documentation and migration patterns",
    });

    expect(res.subagent_type).toBe("librarian");
    expect(res.continueWith).toContain('subagent_type="librarian"');
    expect(res.prompt).toContain("Find React 19 documentation");
  });
});
