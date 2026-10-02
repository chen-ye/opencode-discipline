import * as path from "node:path";
import * as fs from "node:fs";
import { GuardViolationError, type WriteGuardOptions } from "../types.js";

export interface ToolExecuteContext {
  tool: string;
  args: Record<string, unknown>;
  result?: unknown;
  output?: unknown;
}

export function createWriteExistingFileGuard(
  readSet: Set<string>,
  options?: WriteGuardOptions & { workspaceRoot?: string }
) {
  const root = options?.workspaceRoot || process.cwd();

  function resolvePath(p: string): string {
    return path.isAbsolute(p) ? path.resolve(p) : path.resolve(root, p);
  }

  return {
    trackRead(filePath: string) {
      if (!filePath) return;
      const resolved = resolvePath(filePath);
      readSet.add(resolved);
    },

    beforeToolExecute(context: ToolExecuteContext) {
      if (options && options.enabled === false) {
        return;
      }

      const toolName = context.tool;
      const isReadTool = ["read", "Read"].includes(toolName);
      const isWriteTool = ["write", "Write", "edit", "Edit"].includes(toolName);

      if (isReadTool) {
        const filePath = context.args?.filePath || context.args?.path;
        if (filePath && typeof filePath === "string") {
          const resolved = resolvePath(filePath);
          readSet.add(resolved);
        }
      }

      if (isWriteTool) {
        const filePath = context.args?.filePath || context.args?.path;
        if (filePath && typeof filePath === "string") {
          const resolved = resolvePath(filePath);
          // Check if allowed or blocked paths from options if needed, but primary check is file existence and readSet.
          if (options?.blockedPaths) {
            for (const blocked of options.blockedPaths) {
              const resolvedBlocked = path.resolve(blocked);
              if (resolved.startsWith(resolvedBlocked)) {
                throw new GuardViolationError(`Safety Violation: Path is blocked: ${filePath}`);
              }
            }
          }

          if (options?.allowedPaths) {
            let allowed = false;
            for (const allow of options.allowedPaths) {
              const resolvedAllow = path.resolve(allow);
              if (resolved.startsWith(resolvedAllow)) {
                allowed = true;
                break;
              }
            }
            if (!allowed) {
              throw new GuardViolationError(`Safety Violation: Path not in allowed paths: ${filePath}`);
            }
          }

          const exists = fs.existsSync(resolved);
          if (exists && !readSet.has(resolved)) {
            throw new GuardViolationError(
              `Safety Violation: You must call Read before modifying existing file: ${filePath}`
            );
          }
        }
      }
    },

    afterToolExecute(context: ToolExecuteContext) {
      const toolName = context.tool;
      const isReadTool = ["read", "Read"].includes(toolName);
      if (isReadTool) {
        const filePath = context.args?.filePath || context.args?.path;
        if (filePath && typeof filePath === "string") {
          const resolved = resolvePath(filePath);
          readSet.add(resolved);
        }
      }
    },
  };
}
