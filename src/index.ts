import { define } from "@opencode-ai/plugin/v2/promise";
import type { PluginContext } from "@opencode-ai/plugin/v2/promise";
import type {
  OpenCodeV2Context,
  OpenCodeToolHookEvent,
  PluginConfig,
  CategoryModelMap,
  OpenChamberModelRef,
} from "./types.js";
import { createWriteExistingFileGuard } from "./guards/write-guard.js";
import { createNotepadWriteGuard } from "./guards/notepad-write-guard.js";
import { transformToolResultText } from "./guards/output-truncator.js";
import { createPlannerGuard } from "./guards/planner-guard.js";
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
  parseModelRef,
} from "./tools/delegate-task.js";
import { createDirectoryReadmeInjector } from "./guards/directory-readme-injector.js";
import { createEscalationGuard } from "./guards/escalation-guard.js";
import { createNotepadTools } from "./tools/notepad-tools.js";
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
  PlannerRestrictionOptions,
  CodeModeGuardOptions,
  IntentGateOptions,
  SessionCompactingEvent,
  OpenCodeV2ToolDefinition,
} from "./types.js";

export { createWriteExistingFileGuard } from "./guards/write-guard.js";
export { createNotepadWriteGuard, isNotepadFilePath } from "./guards/notepad-write-guard.js";
export { transformToolResultText } from "./guards/output-truncator.js";
export { createPlannerGuard } from "./guards/planner-guard.js";
export { createBashGuard, transformCommand, evaluateCommandSegment, splitCommandSegments, tokenizeCommand } from "./guards/bash-guard.js";
export { createCodeModeGuard, inspectCodeModeFetch, tokenizeJsCode } from "./guards/codemode-guard.js";
export { createEscalationGuard, validateDecisionEndpoint } from "./guards/escalation-guard.js";
export type { EscalationGuardOptions } from "./guards/escalation-guard.js";
export { createIntentGate } from "./transforms/intent-gate.js";
export { createCompactionPreserver, COMPACTION_DIRECTIVE } from "./transforms/compaction.js";
export {
  SUBAGENT_CONTRACT_DIRECTIVE,
  SUBAGENT_CONTRACT_NO_NOTEPAD_DIRECTIVE,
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
  SkillResolutionOptions,
  PrepareSubagentPromptOptions,
  EnrichSubagentOptions,
} from "./tools/delegate-task.js";
export {
  NOTE_CATEGORIES,
  ACTIVE_NOTES_HEADER,
  createNotepadTools,
  resolveCanonicalProjectRoot,
  resolveNotepadProjectDir,
} from "./tools/notepad-tools.js";
export type {
  NoteCategory,
  ReadNoteCategory,
  NotepadToolsOptions,
  ParsedNoteEntry,
} from "./tools/notepad-tools.js";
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

function toHostModelRef(ref: OpenChamberModelRef): { providerID: string; id: string; variant?: string } {
  return ref.variant
    ? { providerID: ref.providerID, id: ref.modelID, variant: ref.variant }
    : { providerID: ref.providerID, id: ref.modelID };
}

function findSubagentToolEntry(tools: unknown): { description?: string } | undefined {
  if (!tools || typeof tools !== "object") return undefined;
  if (Array.isArray(tools)) {
    for (const item of tools) {
      if (item && typeof item === "object" && (item as Record<string, unknown>).name === "subagent") {
        return item as { description?: string };
      }
    }
    return undefined;
  }
  return (tools as Record<string, { description?: string } | undefined>).subagent;
}

function pruneCatalogTools(tools: unknown, hiddenTools: ReadonlySet<string>): void {
  if (hiddenTools.size === 0 || !tools || typeof tools !== "object") return;
  if (Array.isArray(tools)) {
    for (let i = tools.length - 1; i >= 0; i--) {
      const item = tools[i];
      if (item && typeof item === "object" && hiddenTools.has(String((item as Record<string, unknown>).name))) {
        tools.splice(i, 1);
      }
    }
    return;
  }
  const toolMap = tools as Record<string, unknown>;
  for (const name of hiddenTools) {
    delete toolMap[name];
  }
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
  const plannerGuard = createPlannerGuard({ enabled: config.plannerRestriction });
  const intentGate = createIntentGate({ enabled: config.intentGateEnabled });
  const compactionPreserver = createCompactionPreserver();
  const toolUsageGuard = createToolUsageGuard();
  const bashGuard = createBashGuard({ enabled: config.bashGuardEnabled ?? true });
  const codeModeGuard = createCodeModeGuard({ enabled: config.codeModeGuardEnabled ?? true });
  const jsonErrorRecovery = createJsonErrorRecovery();
  const directoryReadmeInjector = createDirectoryReadmeInjector({ workspaceRoot });
  const notepadTools = createNotepadTools({
    workspaceRoot,
    openchamberDataDir: config.openchamberDataDir,
    enabled: config.notepadToolsEnabled,
  });
  const initialRoutingConfig = loadOpenChamberRoutingConfig(config.openchamberDataDir);
  const routingImplementModel =
    initialRoutingConfig.categories.find((c) => c.id === "implement")?.model ??
    initialRoutingConfig.fallback ??
    undefined;
  const routingHardModel =
    initialRoutingConfig.categories.find((c) => c.id === "hard")?.model ??
    initialRoutingConfig.fallback ??
    undefined;

  const escalationGuard = createEscalationGuard({
    enabled: config.escalationGuardEnabled,
    baseModel: parseModelRef(config.escalationBaseModel) ?? routingImplementModel,
    strongerModel: parseModelRef(config.escalationStrongerModel) ?? routingHardModel,
    decisionStruggleEnabled: config.decisionStruggleEnabled,
    decisionEndpoint: config.decisionEndpoint,
    switchModel:
      typeof v2Ctx.session?.switchModel === "function"
        ? (input) =>
            v2Ctx.session!.switchModel!({
              sessionID: input.sessionID,
              model: toHostModelRef(input.model),
            })
        : undefined,
    getSessionModel:
      typeof v2Ctx.session?.get === "function"
        ? async (sessionID) => {
            const info = (await v2Ctx.session!.get!({ sessionID })) as
              | { model?: unknown; data?: { model?: unknown } }
              | undefined;
            return parseModelRef(info?.model ?? info?.data?.model) ?? undefined;
          }
        : undefined,
  });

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
      if (config.escalationGuardEnabled !== false && typeof editor.add === "function") {
        for (const tool of escalationGuard.tools) {
          editor.add(tool);
        }
      }
      if (typeof editor.add === "function") {
        for (const tool of notepadTools.tools) {
          editor.add(tool);
        }
      }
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
          const sub = findSubagentToolEntry(tools);
          if (sub && typeof sub.description === "string") {
            sub.description = updateSubagentDescriptionCategories(sub.description, routingConfig);
            backgroundFlipArmed = sub.description.startsWith(
              SUBAGENT_BACKGROUND_DEFAULT_DESCRIPTION
            );
          }

          const eventAgent = typeof event.agent === "string" ? event.agent : undefined;
          const eventSessionID = typeof event.sessionID === "string" ? event.sessionID : undefined;
          const hiddenTools = escalationGuard.getHiddenToolNames({
            agent: eventAgent,
            sessionID: eventSessionID,
          });
          pruneCatalogTools(tools, hiddenTools);
        }
      });
    } catch {}

    try {
      await v2Ctx.session.hook("compaction", async (event) => {
        const noteSummary = await notepadTools.getCompactionSummary();
        compactionPreserver.onCompacting(
          event as { sessionID: string; system?: string | Array<{ type: string; text?: string }> },
          noteSummary
        );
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
          notepadToolsEnabled: config.notepadToolsEnabled,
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
      plannerGuard.beforeToolExecute(merged);
      bashGuard.beforeToolExecute(merged);
      codeModeGuard.beforeToolExecute(merged);
      escalationGuard.beforeToolExecute(merged);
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
        error: event.error,
        output: event.result ?? event.output,
        result: event.result ?? event.output,
      };
      writeGuard.afterToolExecute(target);

      const toolLower = event.tool.toLowerCase();
      if (toolLower === "shell" || toolLower === "bash") {
        target.result = transformToolResultText(target.result, (text) =>
          detectWaitingForInput(text) ? `${text}${INTERACTIVE_PROMPT_WARNING}` : text
        ).result;
      }

      const isEscalatedExecutor =
        typeof target.sessionID === "string" &&
        escalationGuard.getSessionState(target.sessionID)?.phase === "escalated";
      if (!isEscalatedExecutor) {
        toolUsageGuard.afterToolExecute(target);
      }
      jsonErrorRecovery.afterToolExecute(target);
      await directoryReadmeInjector.afterToolExecute(target, workspaceRoot);
      await escalationGuard.afterToolExecute(target);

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
          if (agent.model) {
            const modelRef = parseModelRef(agent.model);
            if (modelRef) draft.model = toHostModelRef(modelRef);
          }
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
