import { define } from "@opencode-ai/plugin/v2/promise";
import type { PluginContext } from "@opencode-ai/plugin/v2/promise";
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
import type { PluginConfig } from "./types.js";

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

export async function setup(ctx: PluginContext, config: PluginConfig = {}) {
  const readSet = new Set<string>();
  const workspaceRoot =
    (ctx as any).location?.directory ||
    (ctx as any).directory ||
    (ctx as any).worktree ||
    (ctx as any).options?.directory ||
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
    client: (ctx as any).client,
  });

  if ((ctx as any).tool && typeof (ctx as any).tool.hook === "function") {
    await (ctx as any).tool.hook("execute.before", async (event: any) => {
      const merged = {
        tool: event.tool,
        sessionID: event.sessionID,
        agent: event.agent,
        args: event.input || event.args,
      };
      writeGuard.beforeToolExecute(merged);
      prometheusGuard.beforeToolExecute(merged);
      bashGuard.beforeToolExecute(merged);
      if (merged.args?.command && event.input?.command) {
        event.input.command = merged.args.command;
      }
      if (merged.args?.command && event.args?.command) {
        event.args.command = merged.args.command;
      }
      prometheusGuard.beforeToolExecute(merged);
      const warning = toolUsageGuard.beforeToolExecute(merged);
      if (warning && event) {
        event.warning = warning.warning;
      }
    });

    await (ctx as any).tool.hook("execute.after", async (event: any) => {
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
        outputTruncator.afterToolExecute(event.result);
        if (event.result.output) {
          outputTruncator.afterToolExecute(event.result.output);
          if (typeof event.result.output.content === "string") {
            event.result.output.content = outputTruncator.truncateString(event.result.output.content);
          }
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
  if ((ctx as any).agent && typeof (ctx as any).agent.transform === "function") {
    const builtinAgents = await loadBuiltinAgents({ workspaceRoot });
    await (ctx as any).agent.transform((editor: any) => {
      for (const agent of builtinAgents) {
        editor.update(agent.id, (draft: any) => {
          draft.name = agent.name;
          if (agent.description) draft.description = agent.description;
          draft.mode = agent.mode;
          draft.hidden = agent.hidden;
          draft.system = agent.system;
          if (agent.color) draft.color = agent.color;
          if (agent.steps) draft.steps = agent.steps;
          if (agent.model) draft.model = agent.model;
          if (agent.permissions && agent.permissions.length > 0) {
            draft.permissions = [...(draft.permissions || []), ...agent.permissions];
          }
        });
      }
    });
  }

  // Register tools if agent/tool hook is available
  if ((ctx as any).agent && typeof (ctx as any).agent.tool === "function") {
    await (ctx as any).agent.tool(async () => ({
      delegate_task: delegateTaskTool,
      ...monitorTools,
    }));
  }
  // Register hooks if available on ctx.aisdk
  const aisdk = (ctx as any).aisdk;
  if (aisdk) {
    if (typeof aisdk["tool.definition"] === "function") {
      await aisdk["tool.definition"](async (input: any, output: any) => {
        if (input.toolID === "todowrite") {
          output.description = TODOWRITE_SCHEMA_DESCRIPTION;
        }
      });
    }

    if (typeof aisdk["tool.execute.before"] === "function") {
      await aisdk["tool.execute.before"](async (input: any, output: any) => {
        const merged = Object.assign({}, input, output);
        writeGuard.beforeToolExecute(merged);
        prometheusGuard.beforeToolExecute(merged);
        bashGuard.beforeToolExecute(merged);
        if (merged.args?.command && output?.args?.command) {
          output.args.command = merged.args.command;
        }
        prometheusGuard.beforeToolExecute(merged);
        const warning = toolUsageGuard.beforeToolExecute(merged);
        if (warning && output) {
          output.warning = warning.warning;
        }
      });
    }

    if (typeof aisdk["tool.execute.after"] === "function") {
      await aisdk["tool.execute.after"](async (input: any, output: any) => {
        const target = Object.assign({}, input, output);
        writeGuard.afterToolExecute(target);
        outputTruncator.afterToolExecute(target);
        toolUsageGuard.afterToolExecute(target);
        jsonErrorRecovery.afterToolExecute(target);
        await directoryReadmeInjector.afterToolExecute(target, workspaceRoot);
        if (output && typeof target.output === "string") {
          output.output = target.output;
        }
      });
    }
    if (typeof aisdk["chat.message"] === "function") {
      await aisdk["chat.message"](async (_input: any, output: any) => {
        intentGate.chatMessage(output);
      });
    }

    if (typeof aisdk["experimental.chat.messages.transform"] === "function") {
      await aisdk["experimental.chat.messages.transform"](async (_input: any, output: any) => {
        if (output && output.messages) {
          output.messages = intentGate.messagesTransform(output.messages);
        }
      });
    }

    if (typeof aisdk["experimental.session.compacting"] === "function") {
      await aisdk["experimental.session.compacting"](async (_input: any, output: any) => {
        compactionPreserver.onCompacting(output);
      });
    }

    if (typeof aisdk.event === "function") {
      await aisdk.event(async (input: any) => {
        await boulderContinuation.onEvent(input, {
          session: {
            prompt: async (_text: string) => {}
          }
        });
      });
    }
  }
}

// Dual server export for backward compatibility with v1 plugin modules
export async function server(input: any, options: any = {}) {
  const config: PluginConfig = options || {};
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

  return {
    async config(configData: any) {
      if (configData) {
        if (!configData.agent) configData.agent = {};
        const builtinAgents = await loadBuiltinAgents({ workspaceRoot });
        for (const agent of builtinAgents) {
          configData.agent[agent.id] = {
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
      delegate_task: delegateTaskTool,
      ...monitorTools,
    },
    async "tool.definition"(inputData: any, outputData: any) {
      if (inputData.toolID === "todowrite") {
        outputData.description = TODOWRITE_SCHEMA_DESCRIPTION;
      }
    },
    async "tool.execute.before"(inputData: any, outputData: any) {
      const merged = Object.assign({}, inputData, outputData);
      writeGuard.beforeToolExecute(merged);
      prometheusGuard.beforeToolExecute(merged);
      bashGuard.beforeToolExecute(merged);
      if (merged.args?.command && outputData?.args?.command) {
        outputData.args.command = merged.args.command;
      }
      const warning = toolUsageGuard.beforeToolExecute(merged);
      if (warning && outputData) {
        outputData.warning = warning.warning;
      }
    },
    async "tool.execute.after"(inputData: any, outputData: any) {
      const target = Object.assign({}, inputData, outputData);
      writeGuard.afterToolExecute(target);
      outputTruncator.afterToolExecute(target);
      toolUsageGuard.afterToolExecute(target);
      jsonErrorRecovery.afterToolExecute(target);
      await directoryReadmeInjector.afterToolExecute(target, workspaceRoot);
      if (outputData && typeof target.output === "string") {
        outputData.output = target.output;
      }
    },
    async "chat.message"(_inputData: any, outputData: any) {
      intentGate.chatMessage(outputData);
    },
    async "experimental.chat.messages.transform"(_inputData: any, outputData: any) {
      if (outputData && outputData.messages) {
        outputData.messages = intentGate.messagesTransform(outputData.messages);
      }
    },
    async "experimental.session.compacting"(_inputData: any, outputData: any) {
      compactionPreserver.onCompacting(outputData);
    },
    async event(eventData: any) {
      await boulderContinuation.onEvent(eventData, {
        session: {
          prompt: async (_text: string) => {}
        }
      });
    }
  };
}

export const plugin = Object.assign(
  define({
    id: "opencode-discipline",
    setup: async (ctx: PluginContext) => {
      await setup(ctx, (ctx as any).options as PluginConfig);
    },
  }),
  { server }
);

export default plugin;
