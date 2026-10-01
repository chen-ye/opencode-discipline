import * as fs from "node:fs";
import * as path from "node:path";

export interface DirectoryReadmeInjectorOptions {
  enabled?: boolean;
  maxBytes?: number;
  workspaceRoot?: string;
}

const DEFAULT_MAX_README_BYTES = 12_000;

export function createDirectoryReadmeInjector(options?: DirectoryReadmeInjectorOptions) {
  const enabled = options?.enabled ?? true;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_README_BYTES;
  const injectedDirectories = new Set<string>();

  return {
    async afterToolExecute(context: {
      tool: string;
      args?: Record<string, unknown>;
      result?: unknown;
    }, workspaceRoot: string = options?.workspaceRoot || process.cwd()) {
      if (!enabled) return;

      const toolLower = context.tool.toLowerCase();
      if (toolLower !== "read") return;

      const filePath = (context.args?.filePath || context.args?.path) as string | undefined;
      if (!filePath || typeof filePath !== "string") return;

      const resolvedFile = path.resolve(workspaceRoot, filePath);
      let currentDir = path.dirname(resolvedFile);
      const rootDir = path.resolve(workspaceRoot);

      // Walk up from file directory to workspace root
      while (currentDir.startsWith(rootDir)) {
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
              content = content.slice(0, maxBytes) + `\n\n[Note: README truncated at ${Math.round(maxBytes / 1024)}KB limit]`;
            }
            const banner = `\n\n[Directory README: ${foundReadmePath}]\n${content}`;

            if (typeof context.result === "string") {
              context.result += banner;
            } else if (context.result && typeof context.result === "object") {
              const res = context.result as Record<string, unknown>;
              if (typeof res.content === "string") {
                res.content += banner;
              }
            }

            injectedDirectories.add(currentDir);
          } catch {
            // Ignore read errors
          }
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
