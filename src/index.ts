import { define } from "@opencode-ai/plugin/v2/promise";
import type { PluginContext } from "@opencode-ai/plugin/v2/promise";
import type {
  OpenCodeV2Context,
  OpenCodeToolHookEvent,
  PluginConfig,
  CategoryModelMap,
} from "./types.js";
import { createWriteExistingFileGuard } from "./guards/write-guard.js";
import { createNotepadWriteGuard } from "./guards/notepad-write-guard.js";
import { createToolOutputTruncator, transformToolResultText } from "./guards/output-truncator.js";
import { createPrometheusGuard } from "./guards/prometheus-guard.js";
import { createToolUsageGuard } from "./guards/tool-usage-guard.js";
import { createBashGuard } from "./guards/bash-guard.js";
import { createCodeModeGuard } from "./guards/codemode-guard.js";
import { createJsonErrorRecovery } from "./guards/json-error-recovery.js";
import { createIntentGate } from "./transforms/intent-gate.js";
import { createCompactionPreserver } from "./transforms/compaction.js";
import {
  SUBAGENT_BACKGROUND_DEFAULT_DESCRIPTION,
  updateSubagentDescriptionCategories,
  buildAugmentedSubagentInputSchema,
  loadOpenChamberRoutingConfig,
  enrichSubagentArgs,
} from "./tools/delegate-task.js";
import { createDirectoryReadmeInjector } from "./guards/directory-readme-injector.js";
import { loadBuiltinAgents } from "./agents/loader.js";

export const INTERACTIVE_PROMPT_WARNING =
  "\n\n[Interactive Stdin Prompt Detected: Command output ended with an interactive prompt. Re-run with non-interactive flags (e.g., --yes).]";

const STDIN_PROMPT_PATTERNS = [
  /\[y\/n\]\s*$/i,
  /\(y\/n\)\s*$/i,
  /\bpassword\s*:\s*$/i,
  /\bpassphrase\s*:\s*$/i,
  /\bcontinue\?\s*$/i,
  /\bproceed\?\s*$/i,
  /\benter\s+choice\s*:\s*$/i,
];

export function detectWaitingForInput(tailText: string): boolean {
  const trimmed = tailText.trimEnd();
  if (!trimmed) return false;
  const lastLine = trimmed.split("\n").pop() || "";
  return STDIN_PROMPT_PATTERNS.some((pattern) => pattern.test(lastLine));
}

export type {
  BuiltinRoutingCategoryId,
  RoutingCategoryId,
  AgentCategory,
  OpenChamberModelRef,
  RoutingCategory,
  EffectiveRoutingConfig,
  CategoryModelMap,
  PluginConfig,
  WriteGuardOptions,
  NotepadGuardOptions,
  OutputTruncatorOptions,
  PrometheusRestrictionOptions,
  CodeModeGuardOptions,
  IntentGateOptions,
  SessionCompactingEvent,
  OpenCodeV2ToolDefinition,
} from "./types.js";

export { createWriteExistingFileGuard } from "./guards/write-guard.js";
export { createNotepadWriteGuard, isNotepadFilePath } from "./guards/notepad-write-guard.js";
export { createToolOutputTruncator, transformToolResultText } from "./guards/output-truncator.js";
export { createPrometheusGuard } from "./guards/prometheus-guard.js";
export { createBashGuard, transformCommand, evaluateCommandSegment, splitCommandSegments, tokenizeCommand } from "./guards/bash-guard.js";
export { createCodeModeGuard, inspectCodeModeFetch, tokenizeJsCode } from "./guards/codemode-guard.js";
export { createIntentGate } from "./transforms/intent-gate.js";
export { createCompactionPreserver, COMPACTION_DIRECTIVE } from "./transforms/compaction.js";
export {
  SUBAGENT_NOTEPAD_DIRECTIVE,
  SUBAGENT_BACKGROUND_DEFAULT_DESCRIPTION,
  BUILTIN_ROUTING_CATEGORIES,
  AGENT_DEFAULT_ROUTING_CATEGORY,
  isAutoModelRef,
  parseModelRef,
  formatModelRef,
  parseOpenChamberRouting,
  resolveOpenChamberDataDir,
  loadOpenChamberRoutingConfig,
  resolveSubagentRouting,
  formatRoutingCategoriesBlock,
  buildAugmentedSubagentDescription,
  updateSubagentDescriptionCategories,
  buildAugmentedSubagentInputSchema,
  resolveSkillMarkdown,
  prepareSubagentPrompt,
  enrichSubagentArgs,
} from "./tools/delegate-task.js";
export type {
  SubagentRoutingInput,
  SubagentRoutingDecision,
  EnrichSubagentOptions,
} from "./tools/delegate-task.js";
export { loadBuiltinAgents, parseAgentMarkdown } from "./agents/loader.js";
export type { AgentDefinition, AgentPermissionRule } from "./agents/loader.js";
export {
  REPORTING_INTEGRITY_SECTION,
  ASYNC_TERMINATION_RULE,
  SUBAGENT_BOUNDARY_RULES,
  SHARED_PROMPT_SECTIONS,
  renderPromptSections,
} from "./agents/shared-sections.js";

const BACKGROUNDABLE_TOOLS = new Set(["shell", "bash", "subagent", "task"]);
const MAX_AUTO_BACKGROUND_MS = 10_000;

export function createAutoBackgroundPromoter(options: {
  defaultWaitMs?: number | undefined;
  promote: (sessionID: string) => Promise<unknown> | unknown;
}) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  function callKey(sessionID: string, callID?: string, tool?: string): string {
    return `${sessionID}::${callID || tool || "call"}`;
  }

  return {
    beforeToolExecute(event: {
      tool: string;
      sessionID?: string | undefined;
      callID?: string | undefined;
      id?: string | undefined;
      args?: Record<string, unknown> | undefined;
    }) {
      const toolLower = event.tool.toLowerCase();
      if (!BACKGROUNDABLE_TOOLS.has(toolLower) || !event.sessionID) return;
      if (event.args?.background === true) return;
      if (event.args?.background === false && typeof event.args?.wait_ms_before_async !== "number") {
        return;
      }

      const rawWait =
        typeof event.args?.wait_ms_before_async === "number"
          ? event.args.wait_ms_before_async
          : options.defaultWaitMs;
      if (typeof rawWait !== "number" || !Number.isFinite(rawWait) || rawWait <= 0) return;

      const waitMs = Math.min(Math.max(1, rawWait), MAX_AUTO_BACKGROUND_MS);
      const key = callKey(event.sessionID, event.callID || event.id, toolLower);
      const existing = timers.get(key);
      if (existing) clearTimeout(existing);

      const sessionID = event.sessionID;
      const timer = setTimeout(() => {
        timers.delete(key);
        Promise.resolve(options.promote(sessionID)).catch(() => {});
      }, waitMs);
      timers.set(key, timer);
    },

    afterToolExecute(event: {
      tool: string;
      sessionID?: string | undefined;
      callID?: string | undefined;
      id?: string | undefined;
    }) {
      if (!event.sessionID) return;
      const key = callKey(event.sessionID, event.callID || event.id, event.tool.toLowerCase());
      const timer = timers.get(key);
      if (timer) {
        clearTimeout(timer);
        timers.delete(key);
      }
    },
  };
}

export async function setup(ctx: OpenCodeV2Context | PluginContext, config: PluginConfig = {}) {
  const globalSymbols = globalThis as unknown as Record<symbol, Set<string> | undefined>;
  const readSetKey = Symbol.for("opencode-discipline.readSet");
  const readSet = globalSymbols[readSetKey] ?? (globalSymbols[readSetKey] = new Set<string>());

  const v2Ctx = ctx as OpenCodeV2Context;
  const workspaceRoot =
    v2Ctx.location?.directory ||
    v2Ctx.directory ||
    v2Ctx.worktree ||
    (typeof v2Ctx.options?.directory === "string" ? v2Ctx.options.directory : undefined) ||
    process.cwd();

  const categoryModels: CategoryModelMap = {
    ...config.categoryModels,
  };

  const writeGuard = createWriteExistingFileGuard(readSet, {
    enabled: config.writeGuardEnabled,
    workspaceRoot,
  });
  const notepadGuard = createNotepadWriteGuard({ enabled: config.notepadGuardEnabled });
  const outputTruncator = createToolOutputTruncator(config.outputTruncatorLimit ?? 50_000, {
    limit: config.outputTruncatorLimit,
  });
  const prometheusGuard = createPrometheusGuard({ enabled: config.prometheusRestriction });
  const intentGate = createIntentGate({ enabled: config.intentGateEnabled });
  const compactionPreserver = createCompactionPreserver();
  const toolUsageGuard = createToolUsageGuard();
  const bashGuard = createBashGuard({ enabled: config.bashGuardEnabled ?? true });
  const codeModeGuard = createCodeModeGuard({ enabled: config.codeModeGuardEnabled ?? true });
  const jsonErrorRecovery = createJsonErrorRecovery();
  const directoryReadmeInjector = createDirectoryReadmeInjector({ workspaceRoot });

  const autoBackground = createAutoBackgroundPromoter({
    defaultWaitMs: config.autoBackgroundMs,
    promote: async (sessionID: string) => {
      if (typeof v2Ctx.session?.background === "function") {
        return await v2Ctx.session.background({ sessionID });
      }
      if (typeof v2Ctx.client?.session?.background === "function") {
        return await v2Ctx.client.session.background({ sessionID });
      }
      if (typeof v2Ctx.client?.experimental?.session?.background === "function") {
        return await v2Ctx.client.experimental.session.background({ sessionID });
      }
    },
  });

  let backgroundFlipArmed = false;

  if (v2Ctx.tool && typeof v2Ctx.tool.transform === "function") {
    await v2Ctx.tool.transform((editor) => {
      if (typeof editor.update === "function") {
        editor.update("subagent", (toolDraft) => {
          const routingConfig = loadOpenChamberRoutingConfig(config.openchamberDataDir);
          toolDraft.description = updateSubagentDescriptionCategories(
            typeof toolDraft.description === "string" ? toolDraft.description : "",
            routingConfig
          );
          toolDraft.input = buildAugmentedSubagentInputSchema();
          backgroundFlipArmed = toolDraft.description.startsWith(
            SUBAGENT_BACKGROUND_DEFAULT_DESCRIPTION
          );
        });
      }
    });
  }

  if (v2Ctx.session && typeof v2Ctx.session.hook === "function") {
    try {
      await v2Ctx.session.hook("prompt", async (event) => {
        const promptObj = event.prompt as { text?: string } | undefined;
        if (promptObj && typeof promptObj.text === "string") {
          promptObj.text = intentGate.messagesTransform(promptObj.text) as string;
        }
      });
    } catch {}

    try {
      await v2Ctx.session.hook("context", async (event) => {
        if (Array.isArray(event.messages)) {
          event.messages = intentGate.messagesTransform(event.messages) as unknown[];
        }
        const tools = event.tools as unknown;
        if (tools && typeof tools === "object") {
          const routingConfig = loadOpenChamberRoutingConfig(config.openchamberDataDir);
          if (Array.isArray(tools)) {
            for (const item of tools) {
              if (item && typeof item === "object" && (item as Record<string, unknown>).name === "subagent") {
                const sub = item as { description?: string };
                if (typeof sub.description === "string") {
                  sub.description = updateSubagentDescriptionCategories(sub.description, routingConfig);
                  backgroundFlipArmed = sub.description.startsWith(
                    SUBAGENT_BACKGROUND_DEFAULT_DESCRIPTION
                  );
                }
              }
            }
          } else {
            const sub = (tools as Record<string, { description?: string } | undefined>).subagent;
            if (sub && typeof sub.description === "string") {
              sub.description = updateSubagentDescriptionCategories(sub.description, routingConfig);
              backgroundFlipArmed = sub.description.startsWith(
                SUBAGENT_BACKGROUND_DEFAULT_DESCRIPTION
              );
            }
          }
        }
      });
    } catch {}

    try {
      await v2Ctx.session.hook("compaction", async (event) => {
        compactionPreserver.onCompacting(event as { sessionID: string; system?: string | Array<{ type: string; text?: string }> });
      });
    } catch {}
  }

  if (v2Ctx.tool && typeof v2Ctx.tool.hook === "function") {
    await v2Ctx.tool.hook("execute.before", async (event: OpenCodeToolHookEvent) => {
      const args = (event.input || event.args || {}) as Record<string, unknown>;
      const toolLower = event.tool.toLowerCase();
      const rawWaitMs = args.wait_ms_before_async;

      if (toolLower === "subagent" || toolLower === "task") {
        enrichSubagentArgs(args, {
          workspaceRoot,
          categoryModels,
          openchamberDataDir: config.openchamberDataDir,
          backgroundFlipArmed,
        });
      }

      const merged = {
        tool: event.tool,
        sessionID: event.sessionID,
        callID: event.callID || event.id,
        agent: event.agent,
        args,
      };
      notepadGuard.beforeToolExecute(merged);
      writeGuard.beforeToolExecute(merged);
      prometheusGuard.beforeToolExecute(merged);
      bashGuard.beforeToolExecute(merged);
      codeModeGuard.beforeToolExecute(merged);
      if (typeof args.command === "string") {
        if (event.input) event.input.command = args.command;
        if (event.args) event.args.command = args.command;
      }
      const warning = toolUsageGuard.beforeToolExecute(merged);
      if (warning && event) {
        event.warning = warning.warning;
      }

      autoBackground.beforeToolExecute({
        ...merged,
        args: rawWaitMs !== undefined ? { ...args, wait_ms_before_async: rawWaitMs } : args,
      });

      delete args.wait_ms_before_async;
      if (toolLower === "subagent" || toolLower === "task") {
        for (const targetObj of [event.input, event.args]) {
          if (!targetObj || typeof targetObj !== "object") continue;
          for (const key of ["agent", "model", "prompt", "background", "sessionID", "description"] as const) {
            if (args[key] !== undefined) {
              targetObj[key] = args[key];
            } else {
              delete targetObj[key];
            }
          }
          for (const stripped of ["category", "skills", "wait_ms_before_async"] as const) {
            delete targetObj[stripped];
          }
        }
      } else {
        if (event.input) delete event.input.wait_ms_before_async;
        if (event.args) delete event.args.wait_ms_before_async;
      }
    });

    await v2Ctx.tool.hook("execute.after", async (event: OpenCodeToolHookEvent) => {
      autoBackground.afterToolExecute({
        tool: event.tool,
        sessionID: event.sessionID,
        callID: event.callID || event.id,
      });

      const args = event.input || event.args || {};
      const target = {
        tool: event.tool,
        sessionID: event.sessionID,
        status: event.status,
        agent: event.agent,
        args,
        output: event.result ?? event.output,
        result: event.result ?? event.output,
      };
      writeGuard.afterToolExecute(target);
      outputTruncator.afterToolExecute(target);

      const toolLower = event.tool.toLowerCase();
      if (toolLower === "shell" || toolLower === "bash") {
        target.result = transformToolResultText(target.result, (text) =>
          detectWaitingForInput(text) ? `${text}${INTERACTIVE_PROMPT_WARNING}` : text
        ).result;
      }

      toolUsageGuard.afterToolExecute(target);
      jsonErrorRecovery.afterToolExecute(target);
      await directoryReadmeInjector.afterToolExecute(target, workspaceRoot);

      if (typeof event.result === "string" && typeof target.result === "string") {
        event.result = target.result;
      }
      if (typeof event.output === "string" && typeof target.result === "string") {
        event.output = target.result;
      }
    });
  }

  if (v2Ctx.agent && typeof v2Ctx.agent.transform === "function") {
    const builtinAgents = await loadBuiltinAgents({ workspaceRoot });
    await v2Ctx.agent.transform((editor) => {
      for (const agent of builtinAgents) {
        editor.update(agent.id, (draft) => {
          draft.name = agent.name;
          if (agent.description) draft.description = agent.description;
          draft.mode = agent.mode;
          draft.hidden = agent.hidden;
          draft.system = agent.system;
          if (agent.color) draft.color = agent.color;
          if (agent.steps) draft.steps = agent.steps;
          if (agent.model) draft.model = agent.model;
          if (agent.permissions && agent.permissions.length > 0) {
            draft.permissions = [...((draft.permissions as unknown[]) || []), ...agent.permissions];
          }
        });
      }
    });
  }
}

export const plugin = define({
  id: "opencode-discipline",
  setup: async (ctx: PluginContext) => {
    await setup(ctx, (ctx.options || {}) as PluginConfig);
  },
});

export default plugin;
