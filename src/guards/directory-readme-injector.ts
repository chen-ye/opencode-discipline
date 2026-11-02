import * as fs from "node:fs";
import * as path from "node:path";
import { transformToolResultText } from "./output-truncator.js";

export interface DirectoryReadmeInjectorOptions {
  enabled?: boolean | undefined;
  maxBytes?: number | undefined;
  workspaceRoot?: string | undefined;
}

const DEFAULT_MAX_README_BYTES = 12_000;

function isWithinOrEqualDir(candidateDir: string, rootDir: string): boolean {
  if (candidateDir === rootDir) return true;
  return rootDir === path.sep
    ? candidateDir.startsWith(path.sep)
    : candidateDir.startsWith(rootDir + path.sep);
}

export function createDirectoryReadmeInjector(options?: DirectoryReadmeInjectorOptions) {
  const enabled = options?.enabled ?? true;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_README_BYTES;
  const injectedDirectories = new Set<string>();

  return {
    async afterToolExecute(
      context: {
        tool: string;
        args?: Record<string, unknown> | undefined;
        result?: unknown;
      },
      workspaceRoot: string = options?.workspaceRoot || process.cwd()
    ) {
      if (!enabled) return;

      const toolLower = context.tool.toLowerCase();
      if (toolLower !== "read") return;

      const filePath = (context.args?.filePath ?? context.args?.path ?? context.args?.file_path) as
        | string
        | undefined;
      if (!filePath || typeof filePath !== "string") return;

      const resolvedFile = path.resolve(workspaceRoot, filePath);
      let currentDir = path.dirname(resolvedFile);
      const rootDir = path.resolve(workspaceRoot);

      while (isWithinOrEqualDir(currentDir, rootDir)) {
        if (injectedDirectories.has(currentDir)) {
          if (currentDir === rootDir) break;
          currentDir = path.dirname(currentDir);
          continue;
        }

        const candidateReadmeNames = ["README.md", "readme.md", "README"];
        let foundReadmePath: string | null = null;

        for (const name of candidateReadmeNames) {
          const candidate = path.join(currentDir, name);
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            foundReadmePath = candidate;
            break;
          }
        }

        if (foundReadmePath && foundReadmePath !== resolvedFile) {
          try {
            let content = fs.readFileSync(foundReadmePath, "utf8");
            if (Buffer.byteLength(content, "utf8") > maxBytes) {
              content =
                content.slice(0, maxBytes) +
                `\n\n[Note: README truncated at ${Math.round(maxBytes / 1024)}KB limit]`;
            }
            const banner = `\n\n[Directory README: ${foundReadmePath}]\n${content}`;
            const { result, changed } = transformToolResultText(
              context.result,
              (text) => `${text}${banner}`
            );
            if (changed) {
              context.result = result;
              injectedDirectories.add(currentDir);
            }
          } catch {}
        }

        if (currentDir === rootDir) break;
        const parentDir = path.dirname(currentDir);
        if (parentDir === currentDir) break;
        currentDir = parentDir;
      }
    },

    clearCache() {
      injectedDirectories.clear();
    },
  };
}
