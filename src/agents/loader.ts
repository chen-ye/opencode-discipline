import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import { renderPromptSections } from "./shared-sections.js";

export interface AgentPermissionRule {
  action: string;
  resource: string;
  effect: "allow" | "deny" | "ask";
}

export interface AgentDefinition {
  id: string;
  name: string;
  description?: string | undefined;
  mode: "primary" | "subagent" | "all";
  hidden: boolean;
  color?: string | undefined;
  system: string;
  steps?: number | undefined;
  model?: unknown;
  permissions?: AgentPermissionRule[] | undefined;
}

export interface LoadBuiltinAgentsOptions {
  templatesDir?: string;
  workspaceRoot?: string;
}

/**
 * Sanitizes frontmatter with unquoted colons to prevent YAML parse failures,
 * mirroring OpenCode 2 core ConfigMarkdown.sanitize.
 */
export function sanitizeFrontmatter(content: string): string {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match || !match[1]) return content;
  const frontmatter = match[1];
  const result = frontmatter.split(/\r?\n/).flatMap((line) => {
    if (line.trim().startsWith("#") || line.trim() === "" || /^\s+/.test(line)) return [line];
    const entry = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*(.*)$/);
    if (!entry || !entry[1] || entry[2] === undefined) return [line];
    const value = entry[2].trim();
    if (value === "" || value === ">" || value === "|" || value.startsWith('"') || value.startsWith("'")) return [line];
    if (!value.includes(":")) return [line];
    return [`${entry[1]}: |-`, `  ${value}`];
  });
  return content.replace(frontmatter, () => result.join("\n"));
}

/**
 * Parses markdown content with YAML frontmatter into a structured AgentDefinition.
 * Mirrors OpenCode 2 core decode logic from packages/core/src/config/plugin/agent.ts.
 */
export function parseAgentMarkdown(content: string, id: string): AgentDefinition {
  let parsed: matter.GrayMatterFile<string>;
  try {
    parsed = matter(content, {});
  } catch {
    parsed = matter(sanitizeFrontmatter(content), {});
  }

  const data = (parsed.data || {}) as Record<string, unknown>;
  const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : id;
  const description = typeof data.description === "string" && data.description.trim() ? data.description.trim() : undefined;
  const mode = data.mode === "primary" || data.mode === "subagent" || data.mode === "all" ? data.mode : "subagent";
  const hidden = typeof data.hidden === "boolean" ? data.hidden : false;
  const color = typeof data.color === "string" ? data.color : undefined;
  const steps = typeof data.steps === "number" ? data.steps : undefined;
  const model = data.model;
  const system = renderPromptSections(parsed.content.trim());

  // Normalize permissions to OpenCode 2 ruleset shape
  let permissions: AgentPermissionRule[] | undefined;
  if (Array.isArray(data.permissions)) {
    permissions = data.permissions.map((p) => {
      const rec = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
      const action = typeof rec.action === "string" ? rec.action : "*";
      const resource = typeof rec.resource === "string" ? rec.resource : "*";
      const effect = rec.effect === "allow" || rec.effect === "deny" || rec.effect === "ask" ? rec.effect : "allow";
      return { action, resource, effect };
    });
  } else if (data.permissions && typeof data.permissions === "object") {
    permissions = Object.entries(data.permissions as Record<string, unknown>).map(([action, effect]) => ({
      action,
      resource: "*",
      effect: effect === "allow" || effect === "deny" || effect === "ask" ? effect : "allow",
    }));
  }

  return {
    id,
    name,
    description,
    mode,
    hidden,
    color,
    system,
    steps,
    model,
    permissions,
  };
}

export function resolveTemplatesDir(workspaceRoot?: string): string | undefined {
  // 1. Relative to this module
  try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const candidate = path.resolve(currentDir, "../../templates/.agents");
    if (existsSync(candidate)) return candidate;
  } catch {
    // Ignore URL resolution errors
  }

  // 2. Relative to workspaceRoot
  if (workspaceRoot) {
    const candidate = path.join(workspaceRoot, "templates", ".agents");
    if (existsSync(candidate)) return candidate;
  }

  // 3. Fallback to process.cwd()
  const cwdCandidate = path.join(process.cwd(), "templates", ".agents");
  if (existsSync(cwdCandidate)) return cwdCandidate;

  return undefined;
}

/**
 * Loads all builtin agent markdown files from templates/.agents/
 */
export async function loadBuiltinAgents(options: LoadBuiltinAgentsOptions = {}): Promise<AgentDefinition[]> {
  const dir = options.templatesDir || resolveTemplatesDir(options.workspaceRoot);
  if (!dir) return [];

  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const agents: AgentDefinition[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const id = entry.name.replace(/\.md$/, "");
      const fullPath = path.join(dir, entry.name);
      const text = await fs.readFile(fullPath, "utf-8");
      agents.push(parseAgentMarkdown(text, id));
    }

    return agents;
  } catch {
    return [];
  }
}
