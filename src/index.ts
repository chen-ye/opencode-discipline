import { define } from "@opencode-ai/plugin/v2/promise";
import type { PluginContext } from "@opencode-ai/plugin/v2/promise";
import { GuardViolationError } from "./types.js";
import type {
  OpenCodeV2Context,
  OpenCodeToolHookEvent,
  PluginConfig,
  CategoryModelMap,
  OpenChamberModelRef,
} from "./types.js";
import { createWriteExistingFileGuard } from "./guards/write-guard.js";
import type { FileReadSnapshot } from "./guards/write-guard.js";
import { transformToolResultText } from "./utils/tool-result-text.js";
import { createBashGuard } from "./guards/bash-guard.js";
import { createCodeModeGuard } from "./guards/codemode-guard.js";
import {
  updateSubagentDescriptionCategories,
  augmentSubagentInputSchema,
  loadOpenChamberRoutingConfig,
  enrichSubagentArgs,
  parseModelRef,
} from "./tools/delegate-task.js";
import { createEscalationGuard } from "./guards/escalation-guard.js";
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
  CodeModeGuardOptions,
  OpenCodeV2ToolDefinition,
} from "./types.js";

export { createWriteExistingFileGuard } from "./guards/write-guard.js";
export type { FileReadSnapshot } from "./guards/write-guard.js";
export { transformToolResultText } from "./utils/tool-result-text.js";
export { createBashGuard, transformCommand, evaluateCommandSegment, splitCommandSegments, tokenizeCommand } from "./guards/bash-guard.js";
export { createCodeModeGuard, inspectCodeModeFetch, tokenizeJsCode } from "./guards/codemode-guard.js";
export { createEscalationGuard, validateDecisionEndpoint } from "./guards/escalation-guard.js";
export type { EscalationGuardOptions } from "./guards/escalation-guard.js";
export {
  SUBAGENT_CONTRACT_DIRECTIVE,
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
  updateSubagentDescriptionCategories,
  augmentSubagentInputSchema,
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
export { loadBuiltinAgents, parseAgentMarkdown } from "./agents/loader.js";
export type { AgentDefinition, AgentPermissionRule } from "./agents/loader.js";
export {
  REPORTING_INTEGRITY_SECTION,
  SUBAGENT_BOUNDARY_RULES,
  SHARED_PROMPT_SECTIONS,
  renderPromptSections,
} from "./agents/shared-sections.js";

function toHostModelRef(ref: OpenChamberModelRef): { providerID: string; id: string; variant?: string } {
  return ref.variant
    ? { providerID: ref.providerID, id: ref.modelID, variant: ref.variant }
    : { providerID: ref.providerID, id: ref.modelID };
}

function isSquadWorkerMetadata(info: unknown): boolean {
  if (!info || typeof info !== "object") return false;
  const rec = info as { metadata?: unknown; data?: { metadata?: unknown } };
  const metadata = rec.metadata ?? rec.data?.metadata;
  if (!metadata || typeof metadata !== "object") return false;
  const openchamber = (metadata as Record<string, unknown>).openchamber;
  if (!openchamber || typeof openchamber !== "object") return false;
  const link = openchamber as Record<string, unknown>;
  return link.kind === "workflow-agent" && typeof link.poolId === "string" && link.poolId.length > 0;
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
  const globalSymbols = globalThis as unknown as Record<symbol, Map<string, FileReadSnapshot> | undefined>;
  const readStatsKey = Symbol.for("opencode-discipline.readStats");
  const readStats = globalSymbols[readStatsKey] ?? (globalSymbols[readStatsKey] = new Map<string, FileReadSnapshot>());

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

  const writeGuard = createWriteExistingFileGuard(readStats, {
    enabled: config.writeGuardEnabled,
    workspaceRoot,
  });
  const bashGuard = createBashGuard({ enabled: config.bashGuardEnabled ?? true });
  const codeModeGuard = createCodeModeGuard({ enabled: config.codeModeGuardEnabled ?? true });
  const initialRoutingConfig = loadOpenChamberRoutingConfig(config.openchamberDataDir);
  const routingImplementModel =
    initialRoutingConfig.categories.find((c) => c.id === "implement")?.model ??
    initialRoutingConfig.fallback ??
    undefined;
  const routingHardModel =
    initialRoutingConfig.categories.find((c) => c.id === "hard")?.model ??
    initialRoutingConfig.fallback ??
    undefined;

  const sessionGet = typeof v2Ctx.session?.get === "function" ? v2Ctx.session.get.bind(v2Ctx.session) : undefined;

  const escalationGuard = createEscalationGuard({
    enabled: config.escalationGuardEnabled,
    baseModel: parseModelRef(config.escalationBaseModel) ?? routingImplementModel,
    strongerModel: parseModelRef(config.escalationStrongerModel) ?? routingHardModel,
    decisionStruggleEnabled: config.decisionStruggleEnabled,
    decisionEndpoint: config.decisionEndpoint,
    isSquadWorker: sessionGet
      ? async (sessionID) => isSquadWorkerMetadata(await sessionGet({ sessionID }))
      : undefined,
    switchModel:
      typeof v2Ctx.session?.switchModel === "function"
        ? (input) =>
            v2Ctx.session!.switchModel!({
              sessionID: input.sessionID,
              model: toHostModelRef(input.model),
            })
        : undefined,
    getSessionModel: sessionGet
      ? async (sessionID) => {
          const info = (await sessionGet({ sessionID })) as
            | { model?: unknown; data?: { model?: unknown } }
            | undefined;
          return parseModelRef(info?.model ?? info?.data?.model) ?? undefined;
        }
      : undefined,
  });

  if (v2Ctx.tool && typeof v2Ctx.tool.transform === "function") {
    await v2Ctx.tool.transform((editor) => {
      if (config.escalationGuardEnabled !== false && typeof editor.add === "function") {
        for (const tool of escalationGuard.tools) {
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
          toolDraft.input = augmentSubagentInputSchema(toolDraft.input);
        });
      }
    });
  }

  if (v2Ctx.session && typeof v2Ctx.session.hook === "function") {
    try {
      await v2Ctx.session.hook("context", async (event) => {
        const tools = event.tools as unknown;
        if (tools && typeof tools === "object") {
          const routingConfig = loadOpenChamberRoutingConfig(config.openchamberDataDir);
          const sub = findSubagentToolEntry(tools);
          if (sub && typeof sub.description === "string") {
            sub.description = updateSubagentDescriptionCategories(sub.description, routingConfig);
          }

          const eventAgent = typeof event.agent === "string" ? event.agent : undefined;
          const eventSessionID = typeof event.sessionID === "string" ? event.sessionID : undefined;
          const knownSquadWorker =
            eventSessionID && sessionGet
              ? await escalationGuard.resolveSquadWorker(eventSessionID)
              : undefined;
          const hiddenTools = escalationGuard.getHiddenToolNames({
            agent: eventAgent,
            sessionID: eventSessionID,
            isSquadWorker: knownSquadWorker,
          });
          pruneCatalogTools(tools, hiddenTools);
        }
      });
    } catch {
      // Hosts without a session context hook skip live tool-catalog pruning.
    }
  }

  if (v2Ctx.tool && typeof v2Ctx.tool.hook === "function") {
    await v2Ctx.tool.hook("execute.before", async (event: OpenCodeToolHookEvent) => {
      const args = (event.input || event.args || {}) as Record<string, unknown>;
      const toolLower = event.tool.toLowerCase();

      if (toolLower === "subagent") {
        enrichSubagentArgs(args, {
          workspaceRoot,
          categoryModels,
          openchamberDataDir: config.openchamberDataDir,
        });
        if (
          typeof args.sessionID === "string" &&
          args.sessionID.trim() &&
          (typeof args.agent !== "string" || !args.agent.trim())
        ) {
          let resolvedAgent: string | undefined;
          if (sessionGet) {
            try {
              const info = (await sessionGet({ sessionID: args.sessionID.trim() })) as
                | { agent?: unknown; data?: { agent?: unknown } }
                | undefined;
              const raw = info?.agent ?? info?.data?.agent;
              if (typeof raw === "string" && raw.trim()) {
                resolvedAgent = raw.trim();
              }
            } catch {
              // Fall back to default subagent when child session lookup fails.
            }
          }
          args.agent = resolvedAgent ?? "general";
        }
      }

      // ConfigAgentPlugin appends opencode.json permissions after user plugin transforms,
      // so enforce Planner's Markdown-only rule here as defense-in-depth.
      if (
        (toolLower === "write" || toolLower === "edit") &&
        typeof event.agent === "string" &&
        event.agent.trim().toLowerCase() === "planner"
      ) {
        const targetPath = args.filePath ?? args.path ?? args.file_path;
        if (typeof targetPath === "string" && !/\.(md|markdown)$/i.test(targetPath.trim())) {
          throw new GuardViolationError(`Planner can only modify Markdown files (.md, .markdown): ${targetPath}`);
        }
      }

      const merged = {
        tool: event.tool,
        sessionID: event.sessionID,
        callID: event.callID || event.id,
        agent: event.agent,
        args,
      };
      writeGuard.beforeToolExecute(merged);
      bashGuard.beforeToolExecute(merged);
      codeModeGuard.beforeToolExecute(merged);
      escalationGuard.beforeToolExecute(merged);
      if (typeof args.command === "string") {
        if (event.input) event.input.command = args.command;
        if (event.args) event.args.command = args.command;
      }

      if (toolLower === "subagent") {
        for (const targetObj of [event.input, event.args]) {
          if (!targetObj || typeof targetObj !== "object") continue;
          for (const key of ["agent", "model", "prompt", "sessionID", "description"] as const) {
            if (args[key] !== undefined) {
              targetObj[key] = args[key];
            } else {
              delete targetObj[key];
            }
          }
          for (const stripped of ["category", "skills"] as const) {
            delete targetObj[stripped];
          }
        }
      }
    });

    await v2Ctx.tool.hook("execute.after", async (event: OpenCodeToolHookEvent) => {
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
          const nextPermissions = [...((draft.permissions as unknown[]) || [])];
          if (agent.permissions && agent.permissions.length > 0) {
            nextPermissions.push(...agent.permissions);
          }
          if (nextPermissions.length > 0) {
            draft.permissions = nextPermissions;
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
