import { define } from "@opencode-ai/plugin/v2/promise";
import type { PluginContext } from "@opencode-ai/plugin/v2/promise";
import type { Plugin, PluginInput, Hooks, Config as OpenCodeConfig, ToolDefinition } from "@opencode-ai/plugin";
import type { OpenCodeV2Context, OpenCodeToolHookEvent, PluginConfig, CategoryModelMap, AgentCategory } from "./types.js";
import { createWriteExistingFileGuard } from "./guards/write-guard.js";
import { createNotepadWriteGuard } from "./guards/notepad-write-guard.js";
import { createToolOutputTruncator } from "./guards/output-truncator.js";
import { createPrometheusGuard } from "./guards/prometheus-guard.js";
import { createToolUsageGuard } from "./guards/tool-usage-guard.js";
import { createBashGuard } from "./guards/bash-guard.js";
import { createCodeModeGuard } from "./guards/codemode-guard.js";
import { createJsonErrorRecovery } from "./guards/json-error-recovery.js";
import { createIntentGate } from "./transforms/intent-gate.js";
import { createCompactionPreserver, COMPACTION_DIRECTIVE } from "./transforms/compaction.js";
import {
  createDelegateTaskTool,
  createTaskControlTools,
  prepareSubagentPrompt,
  DEFAULT_CATEGORY_MODELS,
  type NativeSubagentExecutor,
} from "./tools/delegate-task.js";
import { createDirectoryReadmeInjector } from "./guards/directory-readme-injector.js";
import { loadBuiltinAgents } from "./agents/loader.js";

export const TODOWRITE_SCHEMA_DESCRIPTION = `
Each todo item MUST encode four elements: WHERE, WHY, HOW, and EXPECTED RESULT.
Format: "[WHERE] [HOW] to [WHY] - expect [RESULT]"
GOOD:
- "src/utils/validation.ts: Add validateEmail() for input sanitization - returns boolean"
- "validation.test.ts: Add test for missing @ sign - expect validateEmail('foo') to return false"
BAD:
- "Implement email validation"
- "Add dark mode"
`;

export const INTERACTIVE_PROMPT_WARNING =
  "\n\n[Interactive Stdin Prompt Detected: Command output ended with an interactive prompt. Re-run with non-interactive flags (e.g., --yes).] ";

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
  AgentCategory,
  CategoryModelMap,
  PluginConfig,
  DelegateTaskArgs,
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
export { createToolOutputTruncator } from "./guards/output-truncator.js";
export { createPrometheusGuard } from "./guards/prometheus-guard.js";
export { createBashGuard, transformCommand, evaluateCommandSegment, splitCommandSegments, tokenizeCommand } from "./guards/bash-guard.js";
export { createCodeModeGuard, inspectCodeModeFetch, tokenizeJsCode } from "./guards/codemode-guard.js";
export { createIntentGate } from "./transforms/intent-gate.js";
export { createCompactionPreserver, COMPACTION_DIRECTIVE } from "./transforms/compaction.js";
export {
  createDelegateTaskTool,
  createTaskControlTools,
  clearTrackedTasks,
  prepareSubagentPrompt,
  DEFAULT_CATEGORY_MODELS,
  SUBAGENT_NOTEPAD_DIRECTIVE,
} from "./tools/delegate-task.js";
export type { NativeSubagentExecutor, TrackedTask } from "./tools/delegate-task.js";
export { loadBuiltinAgents, parseAgentMarkdown } from "./agents/loader.js";
export type { AgentDefinition, AgentPermissionRule } from "./agents/loader.js";
export {
  REPORTING_INTEGRITY_SECTION,
  ASYNC_TERMINATION_RULE,
  SUBAGENT_BOUNDARY_RULES,
  SHARED_PROMPT_SECTIONS,
  renderPromptSections,
} from "./agents/shared-sections.js";

const BACKGROUNDABLE_TOOLS = new Set(["shell", "bash", "subagent", "task", "delegate_task"]);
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
      if (event.args?.background === true || event.args?.run_in_background === true) return;

      const rawWait =
        typeof event.args?.wait_ms_before_async === "number"
          ? event.args.wait_ms_before_async
          : options.defaultWaitMs;
      if (typeof rawWait !== "number" || rawWait <= 0) return;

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

function enrichNativeSubagentArgs(
  toolName: string,
  args: Record<string, unknown>,
  workspaceRoot: string,
  categoryModels: CategoryModelMap
): void {
  const lower = toolName.toLowerCase();
  if (lower !== "subagent" && lower !== "task") return;

  if (typeof args.prompt === "string") {
    const skills = Array.isArray(args.skills)
      ? args.skills.filter((s): s is string => typeof s === "string")
      : [];
    const { finalPrompt } = prepareSubagentPrompt(args.prompt, skills, workspaceRoot);
    args.prompt = finalPrompt;
  }

  if (typeof args.category === "string" && !args.model) {
    const cat = args.category as AgentCategory;
    const mapped = categoryModels[cat];
    if (mapped) {
      args.model = mapped;
    }
  }
}

export async function setup(ctx: OpenCodeV2Context | PluginContext, config: PluginConfig = {}) {
  const readSet = new Set<string>();
  const v2Ctx = ctx as OpenCodeV2Context;
  const workspaceRoot =
    v2Ctx.location?.directory ||
    v2Ctx.directory ||
    v2Ctx.worktree ||
    (typeof v2Ctx.options?.directory === "string" ? v2Ctx.options.directory : undefined) ||
    process.cwd();

  const categoryModels: CategoryModelMap = {
    ...DEFAULT_CATEGORY_MODELS,
    ...config.categoryModels,
  };

  const writeGuard = createWriteExistingFileGuard(
    readSet,
    {
      ...(config.writeGuardEnabled !== undefined ? { enabled: config.writeGuardEnabled } : {}),
      workspaceRoot,
    }
  );
  const notepadGuard = createNotepadWriteGuard(
    config.notepadGuardEnabled !== undefined ? { enabled: config.notepadGuardEnabled } : undefined
  );
  const outputTruncator = createToolOutputTruncator(
    config.outputTruncatorLimit ?? 50_000,
    config.outputTruncatorLimit !== undefined ? { limit: config.outputTruncatorLimit } : undefined
  );
  const prometheusGuard = createPrometheusGuard(
    config.prometheusRestriction !== undefined ? { enabled: config.prometheusRestriction } : undefined
  );
  const intentGate = createIntentGate(
    config.intentGateEnabled !== undefined ? { enabled: config.intentGateEnabled } : undefined
  );
  const compactionPreserver = createCompactionPreserver();
  const toolUsageGuard = createToolUsageGuard();
  const bashGuard = createBashGuard({
    enabled: config.bashGuardEnabled !== undefined ? config.bashGuardEnabled : true,
  });
  const codeModeGuard = createCodeModeGuard({
    enabled: config.codeModeGuardEnabled !== undefined ? config.codeModeGuardEnabled : true,
  });
  const jsonErrorRecovery = createJsonErrorRecovery();
  const directoryReadmeInjector = createDirectoryReadmeInjector({ workspaceRoot });

  const autoBackground = createAutoBackgroundPromoter({
    defaultWaitMs: config.autoBackgroundMs,
    promote: async (sessionID: string) => {
      if (typeof v2Ctx.session?.background === "function") {
        return await v2Ctx.session.background({ sessionID });
      }
      const anyClient = v2Ctx.client as any;
      if (typeof anyClient?.session?.background === "function") {
        return await anyClient.session.background({ sessionID });
      }
      if (typeof anyClient?.experimental?.session?.background === "function") {
        return await anyClient.experimental.session.background({ sessionID });
      }
    },
  });

  let capturedNativeSubagentExec: NativeSubagentExecutor | undefined;

  const delegateTaskTool = createDelegateTaskTool({
    categoryModels,
    workspaceRoot,
    client: v2Ctx.client,
    v2Session: v2Ctx.session,
    getNativeSubagentExecutor: () => capturedNativeSubagentExec,
  });
  const taskControlTools = createTaskControlTools({
    workspaceRoot,
    client: v2Ctx.client,
    v2Session: v2Ctx.session,
  });

  if (v2Ctx.tool && typeof v2Ctx.tool.transform === "function") {
    const toolsToRegister: Record<
      string,
      {
        description: string;
        parameters: unknown;
        execute: (args: any, context?: unknown) => Promise<unknown>;
      }
    > = {
      delegate_task: delegateTaskTool,
      ...taskControlTools,
    };

    await v2Ctx.tool.transform((editor) => {
      if (typeof editor.update === "function") {
        editor.update("todowrite", (toolDraft) => {
          toolDraft.description = TODOWRITE_SCHEMA_DESCRIPTION;
        });

        editor.update("subagent", (toolDraft) => {
          if (typeof toolDraft.execute === "function") {
            capturedNativeSubagentExec = toolDraft.execute as NativeSubagentExecutor;
          }
        });
      }

      for (const [name, toolDef] of Object.entries(toolsToRegister)) {
        editor.add({
          name,
          description: toolDef.description,
          input: toolDef.parameters,
          options: { codemode: false },
          execute: async (input: unknown, context?: unknown) => {
            const res = await toolDef.execute((input || {}) as any, context);
            return {
              content: JSON.stringify(res, null, 2),
              metadata: res as unknown as Record<string, unknown>,
            };
          },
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
      });
    } catch {}

    try {
      await v2Ctx.session.hook("compaction", async (event) => {
        if (Array.isArray(event.system)) {
          const hasDirective = event.system.some(
            (part: any) => part && typeof part.text === "string" && part.text.includes(COMPACTION_DIRECTIVE)
          );
          if (!hasDirective) {
            event.system.push({ type: "text", text: COMPACTION_DIRECTIVE });
          }
        } else {
          compactionPreserver.onCompacting(event as { sessionID: string; system?: string });
        }
      });
    } catch {}
  }

  if (v2Ctx.tool && typeof v2Ctx.tool.hook === "function") {
    await v2Ctx.tool.hook("execute.before", async (event: OpenCodeToolHookEvent) => {
      const args = (event.input || event.args || {}) as Record<string, unknown>;
      enrichNativeSubagentArgs(event.tool, args, workspaceRoot, categoryModels);
      if (typeof args.prompt === "string") {
        if (event.input) event.input.prompt = args.prompt;
        if (event.args) event.args.prompt = args.prompt;
      }
      if (typeof args.model === "string") {
        if (event.input) event.input.model = args.model;
        if (event.args) event.args.model = args.model;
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
      autoBackground.beforeToolExecute(merged);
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
        agent: event.agent,
        args,
        output: event.result || event.output,
        result: event.result || event.output,
      };
      writeGuard.afterToolExecute(target);
      outputTruncator.afterToolExecute(target);
      toolUsageGuard.afterToolExecute(target);
      jsonErrorRecovery.afterToolExecute(target);
      await directoryReadmeInjector.afterToolExecute(target, workspaceRoot);

      const toolLower = event.tool.toLowerCase();
      const isShellTool = toolLower === "shell" || toolLower === "bash";

      if (event.result) {
        if (event.result.output && typeof event.result.output.content === "string") {
          if (isShellTool && detectWaitingForInput(event.result.output.content)) {
            event.result.output.content += INTERACTIVE_PROMPT_WARNING.trimEnd();
          }
          event.result.output.content = outputTruncator.truncateString(event.result.output.content);
        }
        if (Array.isArray(event.result.content)) {
          for (const item of event.result.content) {
            if (item && typeof item.text === "string") {
              if (isShellTool && detectWaitingForInput(item.text)) {
                item.text += INTERACTIVE_PROMPT_WARNING.trimEnd();
              }
              item.text = outputTruncator.truncateString(item.text);
            }
          }
        }
      }
    });
  }

  // Register agents via OpenCode 2 Agent transform hook
  if (v2Ctx.agent && typeof v2Ctx.agent.transform === "function") {
    const builtinAgents = await loadBuiltinAgents({ workspaceRoot });
    await v2Ctx.agent.transform((editor) => {
      for (const agent of builtinAgents) {
        (editor as unknown as { update: (id: string, fn: (draft: Record<string, unknown>) => void) => void }).update(agent.id, (draft) => {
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

// Dual server export for backward compatibility with v1 plugin modules
export const server: Plugin = async (input: PluginInput, options = {}) => {
  const config = (options || {}) as PluginConfig;
  const readSet = new Set<string>();
  const workspaceRoot = input?.worktree || input?.directory || process.cwd();

  const categoryModels: CategoryModelMap = {
    ...DEFAULT_CATEGORY_MODELS,
    ...config.categoryModels,
  };

  const writeGuard = createWriteExistingFileGuard(
    readSet,
    {
      ...(config.writeGuardEnabled !== undefined ? { enabled: config.writeGuardEnabled } : {}),
      workspaceRoot,
    }
  );
  const notepadGuard = createNotepadWriteGuard(
    config.notepadGuardEnabled !== undefined ? { enabled: config.notepadGuardEnabled } : undefined
  );
  const outputTruncator = createToolOutputTruncator(
    config.outputTruncatorLimit ?? 50_000,
    config.outputTruncatorLimit !== undefined ? { limit: config.outputTruncatorLimit } : undefined
  );
  const prometheusGuard = createPrometheusGuard(
    config.prometheusRestriction !== undefined ? { enabled: config.prometheusRestriction } : undefined
  );
  const intentGate = createIntentGate(
    config.intentGateEnabled !== undefined ? { enabled: config.intentGateEnabled } : undefined
  );
  const compactionPreserver = createCompactionPreserver();
  const toolUsageGuard = createToolUsageGuard();
  const bashGuard = createBashGuard({
    enabled: config.bashGuardEnabled !== undefined ? config.bashGuardEnabled : true,
  });
  const codeModeGuard = createCodeModeGuard({
    enabled: config.codeModeGuardEnabled !== undefined ? config.codeModeGuardEnabled : true,
  });
  const jsonErrorRecovery = createJsonErrorRecovery();
  const directoryReadmeInjector = createDirectoryReadmeInjector({ workspaceRoot });
  const delegateTaskTool = createDelegateTaskTool({
    categoryModels,
    workspaceRoot,
    client: input?.client,
  });
  const taskControlTools = createTaskControlTools({
    workspaceRoot,
    client: input?.client,
  });

  const autoBackground = createAutoBackgroundPromoter({
    defaultWaitMs: config.autoBackgroundMs,
    promote: async (sessionID: string) => {
      const anyClient = input?.client as any;
      if (typeof anyClient?.session?.background === "function") {
        return await anyClient.session.background({ sessionID });
      }
      if (typeof anyClient?.experimental?.session?.background === "function") {
        return await anyClient.experimental.session.background({ sessionID });
      }
    },
  });

  const hooks: Hooks = {
    async config(configData: OpenCodeConfig) {
      if (configData) {
        if (!configData.agent) configData.agent = {};
        const builtinAgents = await loadBuiltinAgents({ workspaceRoot });
        for (const agent of builtinAgents) {
          (configData.agent as Record<string, unknown>)[agent.id] = {
            name: agent.name,
            description: agent.description,
            mode: agent.mode,
            hidden: agent.hidden,
            prompt: agent.system,
            ...(agent.color ? { color: agent.color } : {}),
            ...(agent.steps ? { steps: agent.steps } : {}),
            ...(agent.model ? { model: agent.model } : {}),
          };
        }
      }
    },
    tool: {
      delegate_task: delegateTaskTool as unknown as ToolDefinition,
      ...(taskControlTools as unknown as Record<string, ToolDefinition>),
    },
    async "tool.definition"(inputData, outputData) {
      if (inputData.toolID === "todowrite") {
        outputData.description = TODOWRITE_SCHEMA_DESCRIPTION;
      }
    },
    async "tool.execute.before"(inputData, outputData) {
      const args = (outputData.args || {}) as Record<string, unknown>;
      enrichNativeSubagentArgs(inputData.tool, args, workspaceRoot, categoryModels);

      const merged = {
        tool: inputData.tool,
        sessionID: inputData.sessionID,
        callID: inputData.callID,
        args,
      };
      notepadGuard.beforeToolExecute(merged);
      writeGuard.beforeToolExecute(merged);
      prometheusGuard.beforeToolExecute(merged);
      bashGuard.beforeToolExecute(merged);
      codeModeGuard.beforeToolExecute(merged);
      if (merged.args?.command && outputData?.args?.command) {
        outputData.args.command = merged.args.command;
      }
      const warning = toolUsageGuard.beforeToolExecute(merged);
      if (warning && outputData) {
        (outputData as { warning?: string }).warning = warning.warning;
      }
      autoBackground.beforeToolExecute(merged);
    },
    async "tool.execute.after"(inputData, outputData) {
      autoBackground.afterToolExecute({
        tool: inputData.tool,
        sessionID: inputData.sessionID,
        callID: inputData.callID,
      });

      const target = {
        tool: inputData.tool,
        sessionID: inputData.sessionID,
        callID: inputData.callID,
        args: (inputData.args || {}) as Record<string, unknown>,
        output: outputData.output,
        result: outputData.output,
      };
      writeGuard.afterToolExecute(target);
      outputTruncator.afterToolExecute(target);
      toolUsageGuard.afterToolExecute(target);
      jsonErrorRecovery.afterToolExecute(target);
      await directoryReadmeInjector.afterToolExecute(target, workspaceRoot);
      const toolLower = inputData.tool.toLowerCase();
      if (typeof target.output === "string") {
        if ((toolLower === "shell" || toolLower === "bash") && detectWaitingForInput(target.output)) {
          target.output += INTERACTIVE_PROMPT_WARNING.trimEnd();
        }
        outputData.output = target.output;
      }
    },
    async "chat.message"(_inputData, outputData) {
      intentGate.chatMessage(outputData);
    },
    async "experimental.chat.messages.transform"(_inputData, outputData) {
      if (outputData && outputData.messages) {
        outputData.messages = intentGate.messagesTransform(outputData.messages) as typeof outputData.messages;
      }
    },
    async "experimental.session.compacting"(inputData, outputData) {
      compactionPreserver.onCompacting({ sessionID: inputData.sessionID, ...outputData });
    },
  };
  return hooks;
};

export const plugin = Object.assign(
  define({
    id: "opencode-discipline",
    setup: async (ctx: PluginContext) => {
      await setup(ctx, (ctx.options || {}) as PluginConfig);
    },
  }),
  { server }
);

export default plugin;
