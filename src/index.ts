import { define } from "@opencode-ai/plugin/v2/promise";
import type { PluginContext } from "@opencode-ai/plugin/v2/promise";
import type { Plugin, PluginInput, Hooks, Config as OpenCodeConfig, ToolDefinition } from "@opencode-ai/plugin";
import type { Event as OpenCodeEvent } from "@opencode-ai/sdk";
import type { OpenCodeV2Context, OpenCodeToolHookEvent, PluginConfig } from "./types.js";
import { createWriteExistingFileGuard } from "./guards/write-guard.js";
import { createToolOutputTruncator } from "./guards/output-truncator.js";
import { createPrometheusGuard } from "./guards/prometheus-guard.js";
import { createToolUsageGuard } from "./guards/tool-usage-guard.js";
import { createBashGuard } from "./guards/bash-guard.js";
import { createJsonErrorRecovery } from "./guards/json-error-recovery.js";
import { createIntentGate } from "./transforms/intent-gate.js";
import { createCompactionPreserver } from "./transforms/compaction.js";
import { createBoulderContinuation } from "./continuation/boulder.js";
import { createDelegateTaskTool } from "./tools/delegate-task.js";
import { createMonitorTools } from "./tools/monitor.js";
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

export type {
  AgentCategory,
  CategoryModelMap,
  PluginConfig,
  DelegateTaskArgs,
  WriteGuardOptions,
  OutputTruncatorOptions,
  PrometheusRestrictionOptions,
  IntentGateOptions,
  SessionCompactingEvent,
  BoulderContinuationOptions,
} from "./types.js";

export { createWriteExistingFileGuard } from "./guards/write-guard.js";
export { createToolOutputTruncator } from "./guards/output-truncator.js";
export { createPrometheusGuard } from "./guards/prometheus-guard.js";
export { createBashGuard, transformCommand, evaluateCommandSegment, splitCommandSegments, tokenizeCommand } from "./guards/bash-guard.js";
export { createIntentGate } from "./transforms/intent-gate.js";
export { createCompactionPreserver } from "./transforms/compaction.js";
export { createBoulderContinuation } from "./continuation/boulder.js";
export { createDelegateTaskTool, DEFAULT_CATEGORY_MODELS } from "./tools/delegate-task.js";
export { loadBuiltinAgents, parseAgentMarkdown } from "./agents/loader.js";
export type { AgentDefinition, AgentPermissionRule } from "./agents/loader.js";

export async function setup(ctx: OpenCodeV2Context | PluginContext, config: PluginConfig = {}) {
  const readSet = new Set<string>();
  const v2Ctx = ctx as OpenCodeV2Context;
  const workspaceRoot =
    v2Ctx.location?.directory ||
    v2Ctx.directory ||
    v2Ctx.worktree ||
    (typeof v2Ctx.options?.directory === "string" ? v2Ctx.options.directory : undefined) ||
    process.cwd();

  const writeGuard = createWriteExistingFileGuard(
    readSet,
    {
      ...(config.writeGuardEnabled !== undefined ? { enabled: config.writeGuardEnabled } : {}),
      workspaceRoot,
    }
  );
  const outputTruncator = createToolOutputTruncator(
    config.outputTruncatorLimit ?? 50_000,
    config.outputTruncatorLimit !== undefined ? { limit: config.outputTruncatorLimit } : undefined
  );
  const prometheusGuard = createPrometheusGuard(
    config.prometheusRestriction !== undefined ? { enabled: config.prometheusRestriction } : undefined
  );
  const toolUsageGuard = createToolUsageGuard();
  const bashGuard = createBashGuard({
    enabled: config.bashGuardEnabled !== undefined ? config.bashGuardEnabled : true,
  });
  const jsonErrorRecovery = createJsonErrorRecovery();
  const directoryReadmeInjector = createDirectoryReadmeInjector({ workspaceRoot });

  if (v2Ctx.tool && typeof v2Ctx.tool.hook === "function") {
    await v2Ctx.tool.hook("execute.before", async (event: OpenCodeToolHookEvent) => {
      const args = (event.input || event.args || {}) as Record<string, unknown>;
      const merged = {
        tool: event.tool,
        sessionID: event.sessionID,
        agent: event.agent,
        args,
      };
      writeGuard.beforeToolExecute(merged);
      prometheusGuard.beforeToolExecute(merged);
      bashGuard.beforeToolExecute(merged);
      if (typeof args.command === "string") {
        if (event.input) event.input.command = args.command;
        if (event.args) event.args.command = args.command;
      }
      const warning = toolUsageGuard.beforeToolExecute(merged);
      if (warning && event) {
        event.warning = warning.warning;
      }
    });

    await v2Ctx.tool.hook("execute.after", async (event: OpenCodeToolHookEvent) => {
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

      if (event.result) {
        if (event.result.output && typeof event.result.output.content === "string") {
          event.result.output.content = outputTruncator.truncateString(event.result.output.content);
        }
        if (Array.isArray(event.result.content)) {
          for (const item of event.result.content) {
            if (item && typeof item.text === "string") {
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

  const writeGuard = createWriteExistingFileGuard(
    readSet,
    {
      ...(config.writeGuardEnabled !== undefined ? { enabled: config.writeGuardEnabled } : {}),
      workspaceRoot,
    }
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
  const boulderContinuation = createBoulderContinuation(
    config.boulderContinuationEnabled !== undefined ? { enabled: config.boulderContinuationEnabled } : undefined
  );
  const toolUsageGuard = createToolUsageGuard();
  const bashGuard = createBashGuard({
    enabled: config.bashGuardEnabled !== undefined ? config.bashGuardEnabled : true,
  });
  const jsonErrorRecovery = createJsonErrorRecovery();
  const directoryReadmeInjector = createDirectoryReadmeInjector({ workspaceRoot });
  const monitorTools = createMonitorTools({ workspaceRoot });
  const delegateTaskTool = createDelegateTaskTool({
    ...(config.categoryModels ? { categoryModels: config.categoryModels } : {}),
    workspaceRoot,
    client: input?.client,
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
      ...(monitorTools as unknown as Record<string, ToolDefinition>),
    },
    async "tool.definition"(inputData, outputData) {
      if (inputData.toolID === "todowrite") {
        outputData.description = TODOWRITE_SCHEMA_DESCRIPTION;
      }
    },
    async "tool.execute.before"(inputData, outputData) {
      const merged = {
        tool: inputData.tool,
        sessionID: inputData.sessionID,
        callID: inputData.callID,
        args: (outputData.args || {}) as Record<string, unknown>,
      };
      writeGuard.beforeToolExecute(merged);
      prometheusGuard.beforeToolExecute(merged);
      bashGuard.beforeToolExecute(merged);
      if (merged.args?.command && outputData?.args?.command) {
        outputData.args.command = merged.args.command;
      }
      const warning = toolUsageGuard.beforeToolExecute(merged);
      if (warning && outputData) {
        (outputData as { warning?: string }).warning = warning.warning;
      }
    },
    async "tool.execute.after"(inputData, outputData) {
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
      if (typeof target.output === "string") {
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
    async event(eventData: { event: OpenCodeEvent }) {
      await boulderContinuation.onEvent(eventData.event, {
        session: {
          prompt: async (_text: string) => {}
        }
      });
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
