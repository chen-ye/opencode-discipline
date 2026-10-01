export interface ToolUsageGuardOptions {
  enabled?: boolean;
}

const FILE_READ_PATTERNS = [
  /^\s*cat\s+(?!-)[^\s|&;]+\s*$/,
  /^\s*head\s+(-n\s+\d+\s+)?(?!-)[^\s|&;]+\s*$/,
  /^\s*tail\s+(-n\s+\d+\s+)?(?!-)[^\s|&;]+\s*$/,
];

export const SEARCH_FETCH_TOOLS = new Set([
  "grep",
  "safe_grep",
  "glob",
  "safe_glob",
  "webfetch",
  "websearch",
]);

export const BASH_READ_WARNING = 
  "[Tool Usage Warning] Prefer the Read tool over `cat`/`head`/`tail` for inspecting file contents. The Read tool provides accurate line tracking, offset slicing, and prevents command output flooding.";

export const ORCHESTRATOR_SEARCH_REMINDER = `
[Agent Usage Reminder]
You executed a search/reconnaissance tool directly in the primary orchestrator session.
RECOMMENDED: For broad, multi-file code exploration or external research, delegate via \`delegate_task\` with category "quick" or agent "explore".
WHY:
- Keeps the orchestrator's context window clean and unpolluted by raw search dumps.
- Subagents execute search and reconnaissance in parallel without blocking orchestrator flow.
`;

export function createToolUsageGuard(options?: ToolUsageGuardOptions) {
  const enabled = options?.enabled ?? true;
  let reminderCount = 0;
  const MAX_SEARCH_REMINDERS = 3;

  return {
    beforeToolExecute(context: { tool: string; args: Record<string, unknown> }) {
      if (!enabled) return;

      const toolLower = context.tool.toLowerCase();
      if (toolLower === "bash" && typeof context.args?.command === "string") {
        const cmd = context.args.command.trim();
        const isFileRead = FILE_READ_PATTERNS.some((pattern) => pattern.test(cmd));
        if (isFileRead) {
          // Augment or annotate warning
          return { warning: BASH_READ_WARNING };
        }
      }
      return null;
    },

    afterToolExecute(context: { tool: string; result?: unknown }) {
      if (!enabled) return;

      const toolLower = context.tool.toLowerCase();
      if (SEARCH_FETCH_TOOLS.has(toolLower) && reminderCount < MAX_SEARCH_REMINDERS) {
        reminderCount++;
        if (typeof context.result === "string") {
          context.result += `\n${ORCHESTRATOR_SEARCH_REMINDER}`;
        } else if (context.result && typeof context.result === "object") {
          const res = context.result as Record<string, unknown>;
          if (typeof res.content === "string") {
            res.content += `\n${ORCHESTRATOR_SEARCH_REMINDER}`;
          }
        }
      }
    },
  };
}
