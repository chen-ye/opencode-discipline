import { GuardViolationError, type PlannerRestrictionOptions } from "../types.js";
import type { ToolExecuteContext } from "./write-guard.js";

export interface PlannerGuardContext extends ToolExecuteContext {
  agent?: string | undefined;
  agentName?: string | undefined;
  context?: {
    agent?: string | undefined;
    agentName?: string | undefined;
    [key: string]: unknown;
  } | undefined;
  [key: string]: unknown;
}

export function createPlannerGuard(options?: PlannerRestrictionOptions) {
  return {
    beforeToolExecute(context: PlannerGuardContext) {
      if (options?.enabled === false) {
        return;
      }

      const toolLower = context.tool.toLowerCase();
      if (toolLower !== "write" && toolLower !== "edit") {
        return;
      }

      const agentVal =
        context.agent ||
        context.agentName ||
        context.context?.agent ||
        context.context?.agentName;

      const isPlanner = typeof agentVal === "string" && agentVal.toLowerCase() === "planner";

      if (isPlanner) {
        const rawPath = context.args?.filePath ?? context.args?.path ?? context.args?.file_path;
        if (typeof rawPath === "string" && rawPath.length > 0) {
          const lowerPath = rawPath.toLowerCase();
          const allowedExtensions = options?.allowedExtensions || [".md", ".markdown"];
          const endsWithAllowed = allowedExtensions.some((ext: string) =>
            lowerPath.endsWith(ext.toLowerCase())
          );
          if (!endsWithAllowed) {
            throw new GuardViolationError(
              "Safety Violation: Planner is strictly restricted to drafting markdown (*.md) plans"
            );
          }
        }
      }
    },
  };
}
