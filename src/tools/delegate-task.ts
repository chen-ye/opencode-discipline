import * as fs from "node:fs";
import * as path from "node:path";
import type { CategoryModelMap, AgentCategory, DelegateTaskArgs, OpenCodeV2Context } from "../types.js";
import type { OpencodeClient } from "@opencode-ai/sdk";
import { SUBAGENT_BOUNDARY_RULES, REPORTING_INTEGRITY_SECTION } from "../agents/shared-sections.js";

export const DEFAULT_CATEGORY_MODELS: CategoryModelMap = {
  quick: "anthropic/claude-3-5-haiku",
  deep: "anthropic/claude-3-5-sonnet",
  ultrabrain: "anthropic/claude-3-opus",
  visual: "anthropic/claude-3-5-sonnet",
  "unspecified-low": "anthropic/claude-3-5-haiku",
  "unspecified-high": "anthropic/claude-3-5-sonnet",
  artistry: "anthropic/claude-3-opus",
};

export const SUBAGENT_NOTEPAD_DIRECTIVE = `[SUBAGENT NOTEPAD DIRECTIVE]
Persist all key architectural decisions, discovered patterns, and blocker issues into the workspace notepad:
- .omo/notepads/learnings.md
- .omo/notepads/decisions.md
- .omo/notepads/issues.md
Append entries only via Edit. Never overwrite historical records with Write.
${SUBAGENT_BOUNDARY_RULES}

${REPORTING_INTEGRITY_SECTION}

`;

const MAX_WAIT_BEFORE_ASYNC_MS = 10_000;

export interface DelegateTaskSessionHandle {
  id?: string;
  prompt?: (text: string) => Promise<unknown>;
  abort?: () => Promise<unknown>;
}

export interface DelegateTaskClient {
  createSession?: (payload: { model?: string; agent?: string; [key: string]: unknown }) => Promise<DelegateTaskSessionHandle>;
  session?: {
    create?: (payload: { model?: string; agent?: string; [key: string]: unknown }) => Promise<DelegateTaskSessionHandle>;
    prompt?: (payload: { sessionID?: string; id?: string; text?: string; [key: string]: unknown }) => Promise<unknown>;
    abort?: (payload: { sessionID?: string; id?: string; [key: string]: unknown }) => Promise<unknown>;
    interrupt?: (payload: { sessionID: string; resume?: boolean }) => Promise<unknown>;
  };
}

export interface TrackedTask {
  sessionID: string;
  status: "running" | "completed" | "error" | "cancelled";
  result?: unknown;
  error?: string | undefined;
  promise?: Promise<unknown> | undefined;
  handle?: DelegateTaskSessionHandle | undefined;
}

const activeTasks = new Map<string, TrackedTask>();

export function clearTrackedTasks(): void {
  activeTasks.clear();
}

export type NativeSubagentExecutor = (
  input: Record<string, unknown>,
  context?: unknown
) => Promise<unknown>;

export interface DelegateTaskOptions {
  categoryModels?: CategoryModelMap | undefined;
  workspaceRoot?: string | undefined;
  client?: OpencodeClient | DelegateTaskClient | undefined;
  v2Session?: OpenCodeV2Context["session"] | undefined;
  getNativeSubagentExecutor?: (() => NativeSubagentExecutor | undefined) | undefined;
}

export type { DelegateTaskArgs } from "../types.js";

export function resolveSkillMarkdown(skillName: string, workspaceRoot: string = process.cwd()): string | null {
  const agentsPath = path.join(workspaceRoot, ".agents", "skills", skillName, "SKILL.md");
  if (fs.existsSync(agentsPath)) {
    try {
      return fs.readFileSync(agentsPath, "utf8");
    } catch {}
  }

  const opencodePath = path.join(workspaceRoot, ".opencode", "skills", skillName, "SKILL.md");
  if (fs.existsSync(opencodePath)) {
    try {
      return fs.readFileSync(opencodePath, "utf8");
    } catch {}
  }

  return null;
}

export function prepareSubagentPrompt(
  prompt: string,
  skills: string[] = [],
  workspaceRoot: string = process.cwd()
): { finalPrompt: string; skillsApplied: string[] } {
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

  let finalPrompt = prompt;
  if (skillContents.length > 0) {
    finalPrompt = skillContents.join("\n\n") + "\n\n" + finalPrompt;
  }

  if (!finalPrompt.includes("[SUBAGENT NOTEPAD DIRECTIVE]")) {
    finalPrompt = SUBAGENT_NOTEPAD_DIRECTIVE + finalPrompt;
  }

  return { finalPrompt, skillsApplied };
}

export function createDelegateTaskTool(options?: DelegateTaskOptions) {
  const categoryModels: CategoryModelMap = {
    ...DEFAULT_CATEGORY_MODELS,
    ...options?.categoryModels,
  };
  const workspaceRoot = options?.workspaceRoot || process.cwd();
  const client = options?.client;
  const getNativeSubagentExecutor = options?.getNativeSubagentExecutor;

  return {
    description:
      "Delegate a task to a specified category or subagent with model resolution, skill injection, and optional wait_ms_before_async / background execution",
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
          description: "Optional short task description",
        },
        background: {
          type: "boolean",
          description: "Run the delegated task asynchronously in the background",
        },
        wait_ms_before_async: {
          type: "number",
          description:
            "Milliseconds to wait for the task to finish before backgrounding it (500 to 10000). Set to a larger value (e.g. 5000-10000) for tasks expected to finish synchronously; set to 500 for tasks intended to run in the background.",
        },
        sessionID: {
          type: "string",
          description: "Optional existing child session ID to resume",
        },
      },
      required: ["prompt"],
    },
    async execute(args: DelegateTaskArgs, invokeContext?: unknown) {
      const targetAgent = args.subagent_type || undefined;
      const category = (args.category || (targetAgent ? undefined : "quick")) as AgentCategory | undefined;
      const model = category
        ? (categoryModels[category] || categoryModels["quick"] || "anthropic/claude-3-5-haiku")
        : undefined;
      const resumeSessionId = args.sessionID || args.session_id || undefined;
      const hasWaitBeforeAsync =
        typeof args.wait_ms_before_async === "number" && args.wait_ms_before_async > 0;
      const runInBackground =
        args.background === true || args.run_in_background === true || hasWaitBeforeAsync;

      const { finalPrompt, skillsApplied } = prepareSubagentPrompt(
        args.prompt,
        args.skills || [],
        workspaceRoot
      );

      const taskClient = client as DelegateTaskClient | undefined;
      const createFn = taskClient?.createSession || taskClient?.session?.create;
      const nativeSubagentExec = getNativeSubagentExecutor?.();
      const targetLabel = targetAgent ? `subagent_type="${targetAgent}"` : `category="${category || "quick"}"`;

      let childSessionId: string | undefined = resumeSessionId;
      let handle: DelegateTaskSessionHandle | undefined;

      const runWork = async (): Promise<unknown> => {
        if (typeof nativeSubagentExec === "function" && typeof createFn !== "function") {
          const nativeRes = await nativeSubagentExec(
            {
              agent: targetAgent || "general",
              description: args.description || `Delegated ${targetAgent || category || "quick"} task`,
              prompt: finalPrompt,
              ...(model ? { model } : {}),
              ...(resumeSessionId ? { sessionID: resumeSessionId } : {}),
              ...(args.background === true || args.run_in_background === true ? { background: true } : {}),
            },
            invokeContext
          );
          if (nativeRes && typeof nativeRes === "object") {
            const nr = nativeRes as {
              output?: { sessionID?: string };
              metadata?: { sessionId?: string; sessionID?: string };
              content?: unknown;
            };
            childSessionId =
              nr.output?.sessionID || nr.metadata?.sessionID || nr.metadata?.sessionId || childSessionId;
            return typeof nr.content === "string" ? nr.content : nativeRes;
          }
          return nativeRes;
        }

        if (typeof createFn === "function") {
          const sessionPayload: { model?: string; agent?: string; sessionID?: string } = {};
          if (model) sessionPayload.model = model;
          if (targetAgent) sessionPayload.agent = targetAgent;
          if (resumeSessionId) sessionPayload.sessionID = resumeSessionId;
          const session = await createFn.call(taskClient?.session || taskClient, sessionPayload);
          if (session) {
            handle = session;
            if (session.id) childSessionId = session.id;
            if (typeof session.prompt === "function") {
              return await session.prompt(finalPrompt);
            }
          }
        }
        return null;
      };

      const tempKey = childSessionId || `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const tracked: TrackedTask = {
        sessionID: tempKey,
        status: "running",
      };
      activeTasks.set(tempKey, tracked);

      const syncSessionKey = () => {
        if (childSessionId && childSessionId !== tempKey) {
          tracked.sessionID = childSessionId;
          activeTasks.set(childSessionId, tracked);
        }
        if (handle) tracked.handle = handle;
      };

      if (runInBackground) {
        const bgPromise = (async () => {
          try {
            const res = await runWork();
            syncSessionKey();
            if (tracked.status === "running") {
              tracked.status = "completed";
              tracked.result = res;
            }
            return res;
          } catch (err) {
            syncSessionKey();
            if (tracked.status === "running") {
              tracked.status = "error";
              tracked.error = err instanceof Error ? err.message : String(err);
            }
            return null;
          }
        })();
        tracked.promise = bgPromise;

        if (hasWaitBeforeAsync) {
          const clampedWait = Math.min(Math.max(0, args.wait_ms_before_async!), MAX_WAIT_BEFORE_ASYNC_MS);
          let timer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            bgPromise,
            new Promise((resolve) => {
              timer = setTimeout(resolve, clampedWait);
            }),
          ]);
          if (timer) clearTimeout(timer);
        }
        syncSessionKey();

        if ((tracked.status as string) !== "running") {
          const sid = childSessionId;
          return {
            status: tracked.status,
            background: false,
            category,
            subagent_type: targetAgent,
            model,
            prompt: finalPrompt,
            skillsApplied,
            result: tracked.result ?? null,
            sessionId: sid,
            continueWith: sid
              ? `to continue: delegate_task(${targetLabel}, prompt="...") (session: ${sid})`
              : `to continue: delegate_task(${targetLabel}, prompt="...")`,
          };
        }

        const sid = childSessionId || tempKey;
        return {
          status: "running" as const,
          background: true,
          category,
          subagent_type: targetAgent,
          model,
          prompt: finalPrompt,
          skillsApplied,
          result: null,
          sessionId: sid,
          continueWith: `to check/wait: task_status(sessionID="${sid}") | to cancel: task_cancel(sessionID="${sid}")`,
        };
      }

      let delegationResult: unknown = null;
      try {
        delegationResult = await runWork();
        syncSessionKey();
        tracked.status = "completed";
        tracked.result = delegationResult;
      } catch (err) {
        syncSessionKey();
        tracked.status = "error";
        tracked.error = err instanceof Error ? err.message : String(err);
        console.warn("[delegate_task] Client session creation/prompt failed:", err);
      }

      const continuePrompt = childSessionId
        ? `delegate_task(${targetLabel}, prompt="...") (session: ${childSessionId})`
        : `delegate_task(${targetLabel}, prompt="...")`;

      return {
        status: tracked.status,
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

export function createTaskControlTools(options?: DelegateTaskOptions) {
  const client = options?.client as DelegateTaskClient | undefined;
  const v2Session = options?.v2Session;

  const taskStatus = {
    description:
      "Check status or block-wait for a background subagent session by sessionID.",
    parameters: {
      type: "object",
      properties: {
        sessionID: { type: "string", description: "Child session ID to inspect or wait on" },
        block: { type: "boolean", description: "Wait for the child session to become idle before returning" },
        timeout: { type: "number", description: "Max wait time in ms when block=true (default: 30000)" },
      },
      required: ["sessionID"],
    },
    async execute(args: { sessionID: string; block?: boolean; timeout?: number }) {
      const tracked = activeTasks.get(args.sessionID);
      const timeoutMs = args.timeout ?? 30_000;

      if (args.block) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const waitTarget =
          tracked?.promise ??
          (typeof (v2Session as any)?.wait === "function"
            ? (v2Session as any).wait({ sessionID: args.sessionID })
            : undefined);
        if (waitTarget) {
          await Promise.race([
            waitTarget,
            new Promise((resolve) => {
              timer = setTimeout(resolve, timeoutMs);
            }),
          ]);
          if (timer) clearTimeout(timer);
        }
      }

      if (tracked) {
        return {
          sessionID: tracked.sessionID,
          status: tracked.status,
          result: tracked.result ?? null,
          ...(tracked.error ? { error: tracked.error } : {}),
        };
      }

      if (typeof v2Session?.get === "function") {
        const info = await v2Session.get({ sessionID: args.sessionID });
        return { sessionID: args.sessionID, info };
      }

      return { error: `No tracked session found for '${args.sessionID}'` };
    },
  };

  const taskCancel = {
    description: "Cancel / interrupt a running background subagent session by sessionID.",
    parameters: {
      type: "object",
      properties: {
        sessionID: { type: "string", description: "Child session ID to cancel" },
      },
      required: ["sessionID"],
    },
    async execute(args: { sessionID: string }) {
      const tracked = activeTasks.get(args.sessionID);
      if (tracked) {
        tracked.status = "cancelled";
      }

      try {
        if (tracked?.handle && typeof tracked.handle.abort === "function") {
          await tracked.handle.abort();
        } else if (v2Session && typeof v2Session.interrupt === "function") {
          await v2Session.interrupt({ sessionID: args.sessionID, resume: false });
        } else if (client?.session && typeof client.session.abort === "function") {
          await client.session.abort({ sessionID: args.sessionID, id: args.sessionID });
        } else if (client?.session && typeof client.session.interrupt === "function") {
          await client.session.interrupt({ sessionID: args.sessionID, resume: false });
        }
      } catch {}

      return {
        sessionID: args.sessionID,
        status: "cancelled" as const,
      };
    },
  };

  return {
    task_status: taskStatus,
    task_cancel: taskCancel,
  };
}
