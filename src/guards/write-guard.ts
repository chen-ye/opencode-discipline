import * as path from "node:path";
import * as fs from "node:fs";
import { GuardViolationError, type WriteGuardOptions } from "../types.js";

export interface ToolExecuteContext {
  tool: string;
  sessionID?: string | undefined;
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

  function makeReadKey(resolvedPath: string, sessionID?: string): string {
    return sessionID ? `${sessionID}::${resolvedPath}` : resolvedPath;
  }

  function hasRead(resolvedPath: string, sessionID?: string): boolean {
    if (sessionID) {
      return readSet.has(`${sessionID}::${resolvedPath}`) || readSet.has(resolvedPath);
    }
    return readSet.has(resolvedPath);
  }

  return {
    trackRead(filePath: string, sessionID?: string) {
      if (!filePath) return;
      const resolved = resolvePath(filePath);
      readSet.add(makeReadKey(resolved, sessionID));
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
          readSet.add(makeReadKey(resolved, context.sessionID));
        }
      }

      if (isWriteTool) {
        const filePath = context.args?.filePath || context.args?.path;
        if (filePath && typeof filePath === "string") {
          const resolved = resolvePath(filePath);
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
          if (exists && !hasRead(resolved, context.sessionID)) {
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
          readSet.add(makeReadKey(resolved, context.sessionID));
        }
      }
    },
  };
}
