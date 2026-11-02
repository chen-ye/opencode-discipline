import { GuardViolationError, type PrometheusRestrictionOptions } from "../types.js";
import type { ToolExecuteContext } from "./write-guard.js";

export interface PrometheusGuardContext extends ToolExecuteContext {
  agent?: string | undefined;
  agentName?: string | undefined;
  context?: {
    agent?: string | undefined;
    agentName?: string | undefined;
    [key: string]: unknown;
  } | undefined;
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

      const agentVal =
        context.agent ||
        context.agentName ||
        context.context?.agent ||
        context.context?.agentName;

      const isPrometheus = typeof agentVal === "string" && agentVal.toLowerCase() === "prometheus";

      if (isPrometheus) {
        const rawPath = context.args?.filePath ?? context.args?.path ?? context.args?.file_path;
        if (typeof rawPath === "string" && rawPath.length > 0) {
          const lowerPath = rawPath.toLowerCase();
          const allowedExtensions = options?.allowedExtensions || [".md", ".markdown"];
          const endsWithAllowed = allowedExtensions.some((ext: string) => lowerPath.endsWith(ext.toLowerCase()));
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
