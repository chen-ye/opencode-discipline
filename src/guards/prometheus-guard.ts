import { GuardViolationError, type PrometheusRestrictionOptions } from "../types";
import type { ToolExecuteContext } from "./write-guard";

export interface PrometheusGuardContext extends ToolExecuteContext {
  agent?: string;
  agentName?: string;
  context?: {
    agent?: string;
    agentName?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export function createPrometheusGuard(options?: PrometheusRestrictionOptions) {
  return {
    beforeToolExecute(context: PrometheusGuardContext) {
      if (options && options.enabled === false) {
        return;
      }

      const toolName = context.tool;
      const isWriteTool = ["write", "Write", "edit", "Edit"].includes(toolName);

      if (!isWriteTool) {
        return;
      }

      // Check if agent is prometheus (case-insensitive)
      const agentVal = 
        context.agent || 
        context.agentName || 
        context.context?.agent || 
        context.context?.agentName;

      const isPrometheus = typeof agentVal === "string" && agentVal.toLowerCase() === "prometheus";

      if (isPrometheus) {
        const filePath = context.args?.filePath || context.args?.path;
        if (filePath && typeof filePath === "string") {
          const lowerPath = filePath.toLowerCase();
          const allowedExtensions = options?.allowedExtensions || [".md", ".markdown"];
          const endsWithAllowed = allowedExtensions.some(ext => lowerPath.endsWith(ext.toLowerCase()));

          if (!endsWithAllowed) {
            throw new GuardViolationError(
              "Safety Violation: Prometheus is strictly restricted to drafting markdown (*.md) plans"
            );
          }
        }
      }
    },
  };
}
