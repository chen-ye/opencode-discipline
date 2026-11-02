import * as path from "node:path";
import * as fs from "node:fs";
import { GuardViolationError, type WriteGuardOptions } from "../types.js";

export interface ToolExecuteContext {
  tool: string;
  sessionID?: string | undefined;
  status?: string | undefined;
  args: Record<string, unknown>;
  result?: unknown;
  output?: unknown;
}

function extractTargetFilePath(args: Record<string, unknown> | undefined): string | undefined {
  const candidate = args?.filePath ?? args?.path ?? args?.file_path;
  return typeof candidate === "string" && candidate.length > 0 ? candidate : undefined;
}

export function createWriteExistingFileGuard(
  readSet: Set<string>,
  options?: WriteGuardOptions & { workspaceRoot?: string | undefined }
) {
  const root = options?.workspaceRoot || process.cwd();

  function resolvePath(p: string): string {
    return path.isAbsolute(p) ? path.resolve(p) : path.resolve(root, p);
  }

  function isWithinOrEqual(candidatePath: string, boundaryPath: string): boolean {
    const target = resolvePath(boundaryPath);
    if (candidatePath === target) return true;
    return target === path.sep
      ? candidatePath.startsWith(path.sep)
      : candidatePath.startsWith(target + path.sep);
  }

  function normalizeSessionKey(sessionID?: string): string {
    return typeof sessionID === "string" && sessionID.trim().length > 0
      ? sessionID.trim()
      : "default";
  }

  function makeReadKey(resolvedPath: string, sessionID?: string): string {
    return `${normalizeSessionKey(sessionID)}::${resolvedPath}`;
  }

  function hasRead(resolvedPath: string, sessionID?: string): boolean {
    return readSet.has(makeReadKey(resolvedPath, sessionID));
  }

  function trackRead(filePath: string | undefined, sessionID?: string): void {
    if (!filePath) return;
    readSet.add(makeReadKey(resolvePath(filePath), sessionID));
  }

  return {
    trackRead,

    beforeToolExecute(context: ToolExecuteContext) {
      if (options?.enabled === false) {
        return;
      }

      const toolLower = context.tool.toLowerCase();
      if (toolLower === "read") {
        trackRead(extractTargetFilePath(context.args), context.sessionID);
        return;
      }

      if (toolLower === "write" || toolLower === "edit") {
        const filePath = extractTargetFilePath(context.args);
        if (!filePath) return;

        const resolved = resolvePath(filePath);
        if (options?.blockedPaths?.some((blocked) => isWithinOrEqual(resolved, blocked))) {
          throw new GuardViolationError(`Safety Violation: Path is blocked: ${filePath}`);
        }

        if (options?.allowedPaths && !options.allowedPaths.some((allow) => isWithinOrEqual(resolved, allow))) {
          throw new GuardViolationError(`Safety Violation: Path not in allowed paths: ${filePath}`);
        }

        if (fs.existsSync(resolved) && !hasRead(resolved, context.sessionID)) {
          throw new GuardViolationError(
            `Safety Violation: You must call Read before modifying existing file: ${filePath}`
          );
        }
      }
    },

    afterToolExecute(context: ToolExecuteContext) {
      if (options?.enabled === false || context.status === "error") {
        return;
      }
      const toolLower = context.tool.toLowerCase();
      if (toolLower === "read" || toolLower === "write" || toolLower === "edit") {
        trackRead(extractTargetFilePath(context.args), context.sessionID);
      }
    },
  };
}
