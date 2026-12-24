import * as path from "node:path";
import * as fs from "node:fs";
import { GuardViolationError, type WriteGuardOptions } from "../types.js";

export interface FileReadSnapshot {
  mtimeMs: number;
  size: number;
}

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

const IGNORED_STAT_CODES = new Set(["ENOENT", "ENOTDIR", "EACCES", "ELOOP"]);

function statFile(resolvedPath: string): FileReadSnapshot | null {
  try {
    const stat = fs.statSync(resolvedPath);
    return { mtimeMs: stat.mtimeMs, size: stat.size };
  } catch (err: unknown) {
    // Missing, unreadable, or symlink-loop paths defer to OpenCode's own error/permission handling.
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code && IGNORED_STAT_CODES.has(code)) {
      return null;
    }
    throw err;
  }
}

export function createWriteExistingFileGuard(
  readSet: Map<string, FileReadSnapshot>,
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

  function trackRead(filePath: string | undefined, sessionID?: string): void {
    if (!filePath) return;
    const resolved = resolvePath(filePath);
    const key = makeReadKey(resolved, sessionID);
    const snapshot = statFile(resolved);
    if (snapshot) {
      readSet.set(key, snapshot);
    } else {
      readSet.delete(key);
    }
  }

  return {
    trackRead,

    beforeToolExecute(context: ToolExecuteContext) {
      if (options?.enabled === false) {
        return;
      }

      const toolLower = context.tool.toLowerCase();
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

        const current = statFile(resolved);
        if (current) {
          const snapshot = readSet.get(makeReadKey(resolved, context.sessionID));
          if (!snapshot) {
            throw new GuardViolationError(
              `Safety Violation: You must call Read before modifying existing file: ${filePath}`
            );
          }
          if (current.mtimeMs !== snapshot.mtimeMs || current.size !== snapshot.size) {
            throw new GuardViolationError(
              `Safety Violation: File changed since your last Read; you must call Read before modifying existing file: ${filePath}`
            );
          }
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
