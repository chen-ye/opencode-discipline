import * as fs from "node:fs";
import * as path from "node:path";
import type { CategoryModelMap, AgentCategory, DelegateTaskArgs } from "../types.js";
import type { OpencodeClient } from "@opencode-ai/sdk";
export const DEFAULT_CATEGORY_MODELS: CategoryModelMap = {
  quick: "anthropic/claude-3-5-haiku",
  deep: "anthropic/claude-3-5-sonnet",
  ultrabrain: "anthropic/claude-3-opus",
  visual: "anthropic/claude-3-5-sonnet",
  "unspecified-low": "anthropic/claude-3-5-haiku",
  "unspecified-high": "anthropic/claude-3-5-sonnet",
  artistry: "anthropic/claude-3-opus",
};

export interface DelegateTaskClient {
  createSession?: (payload: { model?: string; agent?: string; [key: string]: unknown }) => Promise<{
    id?: string;
    prompt?: (text: string) => Promise<unknown>;
  }>;
  session?: {
    create?: (payload: { model?: string; agent?: string; [key: string]: unknown }) => Promise<{
      id?: string;
      prompt?: (text: string) => Promise<unknown>;
    }>;
  };
}

export interface DelegateTaskOptions {
  categoryModels?: CategoryModelMap | undefined;
  workspaceRoot?: string | undefined;
  client?: OpencodeClient | DelegateTaskClient | undefined;
}

export type { DelegateTaskArgs } from "../types.js";

export function resolveSkillMarkdown(skillName: string, workspaceRoot: string = process.cwd()): string | null {
  const agentsPath = path.join(workspaceRoot, ".agents", "skills", skillName, "SKILL.md");
  if (fs.existsSync(agentsPath)) {
    try {
      return fs.readFileSync(agentsPath, "utf8");
    } catch {
      // ignore read error
    }
  }

  const opencodePath = path.join(workspaceRoot, ".opencode", "skills", skillName, "SKILL.md");
  if (fs.existsSync(opencodePath)) {
    try {
      return fs.readFileSync(opencodePath, "utf8");
    } catch {
      // ignore read error
    }
  }

  return null;
}

export function createDelegateTaskTool(options?: DelegateTaskOptions) {
  const categoryModels: CategoryModelMap = {
    ...DEFAULT_CATEGORY_MODELS,
    ...options?.categoryModels,
  };
  const workspaceRoot = options?.workspaceRoot || process.cwd();
  const client = options?.client;

  return {
    description: "Delegate a task to a specified category with model resolution and skill inclusion",
    parameters: {
      type: "object",
      properties: {
        category: {
          type: "string",
          description: "Execution category (e.g., quick, deep, ultrabrain, visual)",
        },
        subagent_type: {
          type: "string",
          description: "Target subagent type (e.g., oracle, explore, metis, momus, librarian)",
        },
        prompt: {
          type: "string",
          description: "Task prompt instruction",
        },
        skills: {
          type: "array",
          items: { type: "string" },
          description: "List of skills to resolve and inject",
        },
        description: {
          type: "string",
          description: "Optional task description",
        },
      },
      required: ["prompt"],
    },
    async execute(args: DelegateTaskArgs) {
      const targetAgent = args.subagent_type || undefined;
      const category = (args.category || (targetAgent ? undefined : "quick")) as AgentCategory | undefined;
      const model = category
        ? (categoryModels[category] || categoryModels["quick"] || "anthropic/claude-3-5-haiku")
        : undefined;

      const skills = args.skills || [];
      const skillsApplied: string[] = [];
      const skillContents: string[] = [];

      for (const skillName of skills) {
        const content = resolveSkillMarkdown(skillName, workspaceRoot);
        if (content !== null) {
          skillsApplied.push(skillName);
          skillContents.push(`[SKILL: ${skillName}]\n${content}`);
        } else {
          console.warn(`[delegate_task] Skill not found, omitting: ${skillName}`);
        }
      }

      let finalPrompt = args.prompt;
      if (skillContents.length > 0) {
        finalPrompt = skillContents.join("\n\n") + "\n\n" + finalPrompt;
      }

      const notepadDirective = `[SUBAGENT NOTEPAD DIRECTIVE]\nPersist all key architectural decisions, discovered patterns, and blocker issues into the workspace notepad:\n- .omo/notepads/learnings.md\n- .omo/notepads/decisions.md\n- .omo/notepads/issues.md\nAppend entries only. Never overwrite historical records.\n\n`;

      if (!finalPrompt.includes("[SUBAGENT NOTEPAD DIRECTIVE]")) {
        finalPrompt = notepadDirective + finalPrompt;
      }

      let delegationResult: unknown = null;
      let childSessionId: string | undefined = undefined;
      const taskClient = client as DelegateTaskClient | undefined;
      const createFn = taskClient?.createSession || taskClient?.session?.create;
      if (typeof createFn === "function") {
        try {
          const sessionPayload: { model?: string; agent?: string } = {};
          if (model) sessionPayload.model = model;
          if (targetAgent) sessionPayload.agent = targetAgent;
          const session = await createFn.call(taskClient?.session || taskClient, sessionPayload);
          if (session && session.id) {
            childSessionId = session.id;
            if (typeof session.prompt === "function") {
              delegationResult = await session.prompt(finalPrompt);
            }
          }
        } catch (err) {
          console.warn("[delegate_task] Client session creation/prompt failed:", err);
        }
      }

      const targetLabel = targetAgent ? `subagent_type="${targetAgent}"` : `category="${category || "quick"}"`;
      const continuePrompt = childSessionId
        ? `delegate_task(${targetLabel}, prompt="...") (session: ${childSessionId})`
        : `delegate_task(${targetLabel}, prompt="...")`;

      return {
        category,
        subagent_type: targetAgent,
        model,
        prompt: finalPrompt,
        skillsApplied,
        result: delegationResult,
        sessionId: childSessionId,
        continueWith: `to continue: ${continuePrompt}`,
      };
    },
  };
}
