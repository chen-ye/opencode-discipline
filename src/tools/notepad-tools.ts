import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import type { OpenCodeV2ToolDefinition } from "../types.js";
import { realPathOrResolved, resolveOpenChamberDataDir } from "./delegate-task.js";

export type NoteCategory = "learning" | "decision" | "issue";
export type ReadNoteCategory = NoteCategory | "all";

export const NOTE_CATEGORIES: ReadonlyArray<NoteCategory> = Object.freeze([
  "learning",
  "decision",
  "issue",
]);

export const ACTIVE_NOTES_HEADER = "[ACTIVE PROJECT NOTES";

const CATEGORY_FILES: Readonly<Record<NoteCategory, string>> = Object.freeze({
  learning: "learnings.md",
  decision: "decisions.md",
  issue: "issues.md",
});

const MAX_NOTE_CONTENT_CHARS = 8_000;
const DEFAULT_READ_LIMIT = 20;
const MAX_READ_LIMIT = 100;
const DEFAULT_COMPACTION_SUMMARY_CHARS = 2_400;
const ENTRY_SPLIT_REGEX =
  /(?=^## \d{4}-\d{2}-\d{2}T\S+ \[category:(?:learning|decision|issue)(?: \| [^\n\]]*)?\]\n)/m;

export interface NotepadToolsOptions {
  workspaceRoot?: string | undefined;
  openchamberDataDir?: string | undefined;
  enabled?: boolean | undefined;
}

export interface ParsedNoteEntry {
  readonly timestamp: string;
  readonly category: NoteCategory;
  readonly header: string;
  readonly body: string;
  readonly raw: string;
  readonly planId?: string | undefined;
}

export function resolveCanonicalProjectRoot(workspaceRoot: string = process.cwd()): string {
  const canonical = realPathOrResolved(workspaceRoot);
  let current = canonical;

  while (true) {
    const dotGitPath = path.join(current, ".git");
    try {
      const stat = fs.statSync(dotGitPath);
      if (stat.isDirectory()) {
        return current;
      }
      if (stat.isFile()) {
        const content = fs.readFileSync(dotGitPath, "utf8");
        const match = content.match(/^gitdir:\s*(.+)$/m);
        if (match?.[1]) {
          const gitDir = path.resolve(current, match[1].trim());
          const commonDirFile = path.join(gitDir, "commondir");
          if (fs.existsSync(commonDirFile)) {
            const relCommon = fs.readFileSync(commonDirFile, "utf8").trim();
            const commonGitDir = realPathOrResolved(path.resolve(gitDir, relCommon));
            return path.basename(commonGitDir) === ".git"
              ? path.dirname(commonGitDir)
              : commonGitDir;
          }
          return current;
        }
      }
    } catch {
      // No .git at this ancestor level
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  return canonical;
}

export function resolveNotepadProjectDir(
  workspaceRoot: string = process.cwd(),
  openchamberDataDir?: string
): string {
  const dataDir = resolveOpenChamberDataDir(openchamberDataDir);
  const canonicalRoot = resolveCanonicalProjectRoot(workspaceRoot);
  const baseSlug =
    path
      .basename(canonicalRoot)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "project";
  const hash = crypto.createHash("sha256").update(canonicalRoot).digest("hex").slice(0, 12);
  return path.join(dataDir, "notepads", `${baseSlug}-${hash}`);
}

function isValidNoteCategory(val: unknown): val is NoteCategory {
  return val === "learning" || val === "decision" || val === "issue";
}

function isValidReadCategory(val: unknown): val is ReadNoteCategory {
  return val === "all" || isValidNoteCategory(val);
}

function sanitizeHeaderTag(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const cleaned = val.replace(/[\r\n|\]]+/g, " ").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 80) : undefined;
}

function parseEntriesFromMarkdown(raw: string, category: NoteCategory): ParsedNoteEntry[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const chunks = trimmed.split(ENTRY_SPLIT_REGEX).map((c) => c.trim()).filter(Boolean);
  const entries: ParsedNoteEntry[] = [];
  for (const chunk of chunks) {
    const newlineIdx = chunk.indexOf("\n");
    const header = newlineIdx >= 0 ? chunk.slice(0, newlineIdx).trim() : chunk;
    const body = newlineIdx >= 0 ? chunk.slice(newlineIdx + 1).trim() : "";
    const tsMatch = header.match(/^## (\d{4}-\d{2}-\d{2}T\S+)/);
    const planMatch = header.match(/\bplan:([^|\]]+)/);
    const parsedPlanId = planMatch?.[1]?.trim();
    entries.push({
      timestamp: tsMatch?.[1] ?? "",
      category,
      header,
      body,
      raw: chunk,
      ...(parsedPlanId ? { planId: parsedPlanId } : {}),
    });
  }
  return entries;
}

export function createNotepadTools(options?: NotepadToolsOptions) {
  const enabled = options?.enabled ?? true;
  const workspaceRoot = options?.workspaceRoot || process.cwd();
  const projectDir = resolveNotepadProjectDir(workspaceRoot, options?.openchamberDataDir);
  const writeQueues = new Map<string, Promise<void>>();

  function enqueueWrite(filePath: string, task: () => Promise<void>): Promise<void> {
    const prev = writeQueues.get(filePath) ?? Promise.resolve();
    const next = prev.then(task, task);
    const tail = next.catch(() => {});
    writeQueues.set(filePath, tail);
    void tail.finally(() => {
      if (writeQueues.get(filePath) === tail) {
        writeQueues.delete(filePath);
      }
    });
    return next;
  }

  async function appendEntry(params: {
    category: NoteCategory;
    content: string;
    planId?: string | undefined;
    agent?: string | undefined;
    sessionID?: string | undefined;
  }): Promise<{ filePath: string; entryHeader: string }> {
    if (!enabled) {
      return { filePath: "", entryHeader: "" };
    }
    const filePath = path.join(projectDir, CATEGORY_FILES[params.category]);
    const timestamp = new Date().toISOString();
    const metaParts = [`category:${params.category}`];
    const safeAgent = sanitizeHeaderTag(params.agent);
    const safeSession = sanitizeHeaderTag(params.sessionID);
    const safePlan = sanitizeHeaderTag(params.planId);
    if (safeAgent) metaParts.push(`agent:${safeAgent}`);
    if (safeSession) metaParts.push(`session:${safeSession}`);
    if (safePlan) metaParts.push(`plan:${safePlan}`);
    const entryHeader = `## ${timestamp} [${metaParts.join(" | ")}]`;
    const serialized = `${entryHeader}\n${params.content}\n\n`;

    await enqueueWrite(filePath, async () => {
      await fsp.mkdir(projectDir, { recursive: true });
      await fsp.appendFile(filePath, serialized, "utf8");
    });

    return { filePath, entryHeader };
  }

  async function readEntries(params?: {
    category?: ReadNoteCategory | undefined;
    planId?: string | undefined;
    limit?: number | undefined;
  }): Promise<ParsedNoteEntry[]> {
    if (!enabled) return [];
    const category = params?.category ?? "all";
    const categories = category === "all" ? NOTE_CATEGORIES : [category];
    const limit = Math.min(Math.max(1, Math.floor(params?.limit ?? DEFAULT_READ_LIMIT)), MAX_READ_LIMIT);
    const allEntries: ParsedNoteEntry[] = [];

    for (const cat of categories) {
      const filePath = path.join(projectDir, CATEGORY_FILES[cat]);
      try {
        const text = await fsp.readFile(filePath, "utf8");
        const parsed = parseEntriesFromMarkdown(text, cat);
        allEntries.push(...parsed);
      } catch {
        // Category file does not exist yet
      }
    }

    const safePlanFilter = sanitizeHeaderTag(params?.planId);
    const filtered = safePlanFilter
      ? allEntries.filter((entry) => entry.planId === safePlanFilter)
      : allEntries;

    filtered.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    return filtered.slice(-limit);
  }

  async function getCompactionSummary(maxChars: number = DEFAULT_COMPACTION_SUMMARY_CHARS): Promise<string | undefined> {
    if (!enabled) return undefined;
    const entries = await readEntries({ category: "all", limit: 12 });
    if (entries.length === 0) return undefined;

    const selected: string[] = [];
    let total = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      const item = entries[i]!;
      const line = `- [${item.category}] ${item.body.replace(/\s+/g, " ").trim()}`;
      const clipped = line.length > 300 ? `${line.slice(0, 297)}...` : line;
      if (total + clipped.length + 1 > maxChars && selected.length > 0) break;
      selected.unshift(clipped);
      total += clipped.length + 1;
    }

    if (selected.length === 0) return undefined;
    return `${ACTIVE_NOTES_HEADER} — Use read_notes for full details]\n${selected.join("\n")}`;
  }

  const appendNoteTool: OpenCodeV2ToolDefinition = {
    name: "append_note",
    description:
      "Atomically append a short working note (learning, decision, or issue) to the out-of-tree OpenChamber project notepad. Safe for concurrent and read-only subagents without editing repository files.",
    options: { codemode: false },
    input: {
      type: "object",
      properties: {
        category: {
          type: "string",
          enum: ["learning", "decision", "issue"],
          description: "Note bucket: 'learning' (discovered pattern/quirk), 'decision' (architectural choice), or 'issue' (blocker/risk).",
        },
        content: {
          type: "string",
          description: "Concise note body (max 8000 characters).",
        },
        plan_id: {
          type: "string",
          description: "Optional active plan ID to tag this note with.",
        },
      },
      required: ["category", "content"],
    },
    async execute(rawInput, rawContext) {
      const input = (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput) ? rawInput : {}) as Record<string, unknown>;
      const ctx = (rawContext && typeof rawContext === "object" ? rawContext : {}) as {
        sessionID?: unknown;
        agent?: unknown;
      };

      if (!isValidNoteCategory(input.category)) {
        return {
          content: "Error: category must be one of 'learning', 'decision', or 'issue'.",
        };
      }
      if (typeof input.content !== "string" || input.content.trim().length === 0) {
        return {
          content: "Error: content must be a non-empty string.",
        };
      }
      const trimmedContent = input.content.trim();
      if (trimmedContent.length > MAX_NOTE_CONTENT_CHARS) {
        return {
          content: `Error: content exceeds ${MAX_NOTE_CONTENT_CHARS} characters (${trimmedContent.length}). Summarize before appending.`,
        };
      }

      const planId = sanitizeHeaderTag(input.plan_id);
      const agent = typeof ctx.agent === "string" ? ctx.agent : undefined;
      const sessionID = typeof ctx.sessionID === "string" ? ctx.sessionID : undefined;

      const { filePath, entryHeader } = await appendEntry({
        category: input.category,
        content: trimmedContent,
        planId,
        agent,
        sessionID,
      });

      return {
        content: `Appended ${input.category} note (${entryHeader}) -> ${filePath}`,
      };
    },
  };

  const readNotesTool: OpenCodeV2ToolDefinition = {
    name: "read_notes",
    description:
      "Read recent project working notes (learnings, decisions, issues) recorded via append_note across waves or prior sessions.",
    options: { codemode: false },
    input: {
      type: "object",
      properties: {
        category: {
          type: "string",
          enum: ["all", "learning", "decision", "issue"],
          description: "Filter by category (default: 'all').",
        },
        plan_id: {
          type: "string",
          description: "Optional plan ID filter.",
        },
        limit: {
          type: "number",
          description: "Maximum recent entries to return (default: 20, max: 100).",
        },
      },
    },
    async execute(rawInput) {
      const input = (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput) ? rawInput : {}) as Record<string, unknown>;
      const category = input.category === undefined ? "all" : input.category;
      if (!isValidReadCategory(category)) {
        return {
          content: "Error: category must be one of 'all', 'learning', 'decision', or 'issue'.",
        };
      }
      const planId = sanitizeHeaderTag(input.plan_id);
      const limit = typeof input.limit === "number" && Number.isFinite(input.limit) ? input.limit : undefined;

      const entries = await readEntries({ category, planId, limit });
      if (entries.length === 0) {
        return {
          content: `No notes recorded${planId ? ` for plan ${planId}` : ""}.`,
        };
      }

      return {
        content: entries.map((e) => e.raw).join("\n\n"),
      };
    },
  };

  return {
    projectDir,
    tools: enabled ? [appendNoteTool, readNotesTool] : [],
    appendEntry,
    readEntries,
    getCompactionSummary,
  };
}
