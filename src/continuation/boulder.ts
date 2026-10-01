export interface BoulderContinuationOptions {
  enabled?: boolean;
  debounceMs?: number;
  promptText?: string;
  sessionPrompt?: (prompt: string) => Promise<any> | any;
  getTodos?: (event: any) => Array<{ status?: string }> | undefined;
}

export const DEFAULT_BOULDER_PROMPT = "Continue working on the next incomplete todo item until all tasks are completed.";

export function createBoulderContinuation(options?: BoulderContinuationOptions) {
  const enabled = options?.enabled ?? true;
  const debounceMs = options?.debounceMs ?? 2000;
  const promptText = options?.promptText ?? DEFAULT_BOULDER_PROMPT;

  let inFlight = false;
  let lastDispatchedAt = 0;

  return {
    async onEvent(event: any, context?: { session?: { prompt?: (text: string) => Promise<any> | any } }) {
      if (!enabled) {
        return;
      }

      if (!event || event.type !== "session.idle") {
        return;
      }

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
      let todos: Array<{ status?: string }> | undefined;
      if (options?.getTodos) {
        todos = options.getTodos(event);
      } else {
        todos = event.todos || event.session?.todos || event.state?.todos;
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
