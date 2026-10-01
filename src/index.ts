import { define } from "@opencode-ai/plugin/v2/promise";
import type { PluginContext } from "@opencode-ai/plugin/v2/promise";
import { createWriteExistingFileGuard } from "./guards/write-guard.js";
import { createToolOutputTruncator } from "./guards/output-truncator.js";
import { createPrometheusGuard } from "./guards/prometheus-guard.js";
import { createToolUsageGuard } from "./guards/tool-usage-guard.js";
import { createJsonErrorRecovery } from "./guards/json-error-recovery.js";
import { createIntentGate } from "./transforms/intent-gate.js";
import { createCompactionPreserver } from "./transforms/compaction.js";
import { createBoulderContinuation } from "./continuation/boulder.js";
import { createDelegateTaskTool } from "./tools/delegate-task.js";
import { createMonitorTools } from "./tools/monitor.js";
import { createDirectoryReadmeInjector } from "./guards/directory-readme-injector.js";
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
export { createIntentGate } from "./transforms/intent-gate.js";
export { createCompactionPreserver } from "./transforms/compaction.js";
export { createBoulderContinuation } from "./continuation/boulder.js";
export { createDelegateTaskTool, DEFAULT_CATEGORY_MODELS } from "./tools/delegate-task.js";

export async function setup(ctx: PluginContext, config: PluginConfig = {}) {
  const readSet = new Set<string>();
  const workspaceRoot = (ctx as any).directory || process.cwd();

  const writeGuard = createWriteExistingFileGuard(
    readSet,
    config.writeGuardEnabled !== undefined ? { enabled: config.writeGuardEnabled } : undefined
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
  const jsonErrorRecovery = createJsonErrorRecovery();
  const directoryReadmeInjector = createDirectoryReadmeInjector({ workspaceRoot });
  const monitorTools = createMonitorTools({ workspaceRoot });
  const delegateTaskTool = createDelegateTaskTool({
    ...(config.categoryModels ? { categoryModels: config.categoryModels } : {}),
    workspaceRoot,
    client: (ctx as any).client,
  });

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
      await aisdk["tool.execute.before"](async (input: any) => {
        writeGuard.beforeToolExecute(input);
        prometheusGuard.beforeToolExecute(input);
        const warning = toolUsageGuard.beforeToolExecute(input);
        if (warning && input) {
          (input as any).warning = warning.warning;
        }
      });
    }

    if (typeof aisdk["tool.execute.after"] === "function") {
      await aisdk["tool.execute.after"](async (input: any) => {
        writeGuard.afterToolExecute(input);
        outputTruncator.afterToolExecute(input);
        toolUsageGuard.afterToolExecute(input);
        jsonErrorRecovery.afterToolExecute(input);
        await directoryReadmeInjector.afterToolExecute(input, workspaceRoot);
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
    config.writeGuardEnabled !== undefined ? { enabled: config.writeGuardEnabled } : undefined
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
  const jsonErrorRecovery = createJsonErrorRecovery();
  const directoryReadmeInjector = createDirectoryReadmeInjector({ workspaceRoot });
  const monitorTools = createMonitorTools({ workspaceRoot });
  const delegateTaskTool = createDelegateTaskTool({
    ...(config.categoryModels ? { categoryModels: config.categoryModels } : {}),
    workspaceRoot,
    client: input?.client,
  });

  return {
    tool: {
      delegate_task: delegateTaskTool,
      ...monitorTools,
    },
    async "tool.definition"(inputData: any, outputData: any) {
      if (inputData.toolID === "todowrite") {
        outputData.description = TODOWRITE_SCHEMA_DESCRIPTION;
      }
    },
    async "tool.execute.before"(inputData: any) {
      writeGuard.beforeToolExecute(inputData);
      prometheusGuard.beforeToolExecute(inputData);
      const warning = toolUsageGuard.beforeToolExecute(inputData);
      if (warning && inputData) {
        inputData.warning = warning.warning;
      }
    },
    async "tool.execute.after"(inputData: any) {
      writeGuard.afterToolExecute(inputData);
      outputTruncator.afterToolExecute(inputData);
      toolUsageGuard.afterToolExecute(inputData);
      jsonErrorRecovery.afterToolExecute(inputData);
      await directoryReadmeInjector.afterToolExecute(inputData, workspaceRoot);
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

export const plugin = define({
  id: "opencode-discipline",
  setup: async (ctx: PluginContext) => {
    await setup(ctx, (ctx as any).options as PluginConfig);
  },
});

export default plugin;
