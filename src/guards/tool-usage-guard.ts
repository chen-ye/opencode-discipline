import { transformToolResultText } from "./output-truncator.js";

export interface ToolUsageGuardOptions {
  enabled?: boolean | undefined;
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

export const NON_ORCHESTRATOR_AGENTS = new Set([
  "explore",
  "librarian",
  "architect",
  "analyst",
  "critic",
  "designer",
  "reviewer",
  "thermos-reviewer",
  "planner",
  "general",
]);

export const BASH_READ_WARNING =
  "[Tool Usage Warning] Prefer the Read tool over `cat`/`head`/`tail` for inspecting file contents. The Read tool provides accurate line tracking, offset slicing, and prevents command output flooding.";

export const ORCHESTRATOR_SEARCH_REMINDER = `
[Agent Usage Reminder]
You executed a search/reconnaissance tool directly in the primary orchestrator session.
RECOMMENDED: For broad, multi-file code exploration or external research, delegate via \`subagent\` with agent "explore" / "librarian" (category "research"), or offer an \`openchamber_workflow\` for large multi-file fan-out.
WHY:
- Keeps the orchestrator's context window clean and unpolluted by raw search dumps.
- Subagents execute search and reconnaissance in parallel without blocking orchestrator flow.
`;

function appendReminderOnce(text: string): string {
  if (text.includes("[Agent Usage Reminder]")) {
    return text;
  }
  return `${text}\n${ORCHESTRATOR_SEARCH_REMINDER}`;
}

export function createToolUsageGuard(options?: ToolUsageGuardOptions) {
  const enabled = options?.enabled ?? true;
  const reminderCounts = new Map<string, number>();
  const MAX_SEARCH_REMINDERS = 3;

  return {
    beforeToolExecute(context: { tool: string; args: Record<string, unknown> }) {
      if (!enabled) return null;

      const toolLower = context.tool.toLowerCase();
      if ((toolLower === "bash" || toolLower === "shell") && typeof context.args?.command === "string") {
        const cmd = context.args.command.trim();
        if (FILE_READ_PATTERNS.some((pattern) => pattern.test(cmd))) {
          return { warning: BASH_READ_WARNING };
        }
      }
      return null;
    },

    afterToolExecute(context: {
      tool: string;
      sessionID?: string | undefined;
      agent?: string | undefined;
      result?: unknown;
    }) {
      if (!enabled) return;

      const toolLower = context.tool.toLowerCase();
      if (!SEARCH_FETCH_TOOLS.has(toolLower)) return;

      if (typeof context.agent === "string" && NON_ORCHESTRATOR_AGENTS.has(context.agent.trim().toLowerCase())) {
        return;
      }

      const sessionKey =
        typeof context.sessionID === "string" && context.sessionID.trim().length > 0
          ? context.sessionID.trim()
          : "default";
      const currentCount = reminderCounts.get(sessionKey) ?? 0;
      if (currentCount >= MAX_SEARCH_REMINDERS) return;

      const { result, changed } = transformToolResultText(context.result, appendReminderOnce);
      if (changed) {
        context.result = result;
        reminderCounts.set(sessionKey, currentCount + 1);
      }
    },
  };
}
