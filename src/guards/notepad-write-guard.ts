import * as path from "node:path";
import { GuardViolationError, type NotepadGuardOptions } from "../types.js";
import type { ToolExecuteContext } from "./write-guard.js";

const DEFAULT_NOTEPAD_DIRS = [
  path.normalize(".omo/notepads"),
  path.normalize(".sisyphus/notepads"),
] as const;

export function isNotepadFilePath(
  filePath: string,
  notepadDirs: readonly string[] = DEFAULT_NOTEPAD_DIRS
): boolean {
  const normalized = path.normalize(filePath);
  return notepadDirs.some(
    (dir) =>
      normalized === dir ||
      normalized.startsWith(`${dir}${path.sep}`) ||
      normalized.includes(`${path.sep}${dir}${path.sep}`) ||
      normalized.endsWith(`${path.sep}${dir}`)
  );
}

export function createNotepadWriteGuard(options?: NotepadGuardOptions) {
  const enabled = options?.enabled ?? true;
  const notepadDirs = options?.notepadDirs
    ? options.notepadDirs.map((d) => path.normalize(d))
    : DEFAULT_NOTEPAD_DIRS;

  return {
    beforeToolExecute(context: ToolExecuteContext) {
      if (!enabled) {
        return;
      }

      const toolName = context.tool;
      if (toolName !== "write" && toolName !== "Write") {
        return;
      }

      const rawPath =
        context.args?.filePath ?? context.args?.path ?? context.args?.file_path;
      if (!rawPath || typeof rawPath !== "string") {
        return;
      }

      if (isNotepadFilePath(rawPath, notepadDirs)) {
        throw new GuardViolationError(
          `Safety Violation: Write to ${rawPath} is blocked because notepad files are append-only and Write would overwrite history. Use Edit to append entries instead.`,
          {
            tool: context.tool,
            filePath: rawPath,
          }
        );
      }
    },
  };
}
