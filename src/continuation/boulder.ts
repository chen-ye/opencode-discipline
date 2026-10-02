export interface BoulderTodoItem {
  status?: string;
  [key: string]: unknown;
}

export interface BoulderContinuationOptions {
  enabled?: boolean;
  debounceMs?: number;
  promptText?: string;
  sessionPrompt?: (prompt: string) => Promise<unknown> | unknown;
  getTodos?: (event: unknown) => Array<BoulderTodoItem> | undefined;
}

export const DEFAULT_BOULDER_PROMPT = "Continue working on the next incomplete todo item until all tasks are completed.";

export function createBoulderContinuation(options?: BoulderContinuationOptions) {
  const enabled = options?.enabled ?? true;
  const debounceMs = options?.debounceMs ?? 2000;
  const promptText = options?.promptText ?? DEFAULT_BOULDER_PROMPT;

  let inFlight = false;
  let lastDispatchedAt = 0;

  return {
    async onEvent(event: unknown, context?: { session?: { prompt?: (text: string) => Promise<unknown> | unknown } }) {
      if (!enabled) {
        return;
      }

      if (!event || typeof event !== "object" || (event as Record<string, unknown>).type !== "session.idle") {
        return;
      }

      const eventRecord = event as Record<string, unknown>;

      // Check single-flight lock
      if (inFlight) {
        return;
      }

      // Check debounce window
      const now = Date.now();
      if (now - lastDispatchedAt < debounceMs) {
        return;
      }

      // Inspect todos
      let todos: Array<BoulderTodoItem> | undefined;
      if (options?.getTodos) {
        todos = options.getTodos(event);
      } else {
        const sessionRecord = eventRecord.session as Record<string, unknown> | undefined;
        const stateRecord = eventRecord.state as Record<string, unknown> | undefined;
        todos = (eventRecord.todos || sessionRecord?.todos || stateRecord?.todos) as Array<BoulderTodoItem> | undefined;
      }
      if (!todos || !Array.isArray(todos)) {
        return;
      }

      const hasIncomplete = todos.some(
        (t) => t && (t.status === "pending" || t.status === "in_progress")
      );

      if (!hasIncomplete) {
        return;
      }

      // Acquire lock and update timestamp
      inFlight = true;
      lastDispatchedAt = now;

      try {
        const promptFn = options?.sessionPrompt || context?.session?.prompt;
        if (promptFn) {
          await promptFn(promptText);
        }
      } finally {
        inFlight = false;
      }
    },
  };
}
