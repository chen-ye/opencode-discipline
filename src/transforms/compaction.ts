import { type SessionCompactingEvent } from "../types.js";

export const COMPACTION_DIRECTIVE =
  "[CRITICAL POST-COMPACTION DIRECTIVE: Maintain todo discipline, continue execution of incomplete plan tasks, verify every step, and do not stop prematurely]";

export interface CompactionPreserverOptions {
  enabled?: boolean;
}

export function createCompactionPreserver(options?: CompactionPreserverOptions) {
  return {
    onCompacting(event: SessionCompactingEvent) {
      if (options && options.enabled === false) {
        return;
      }
      if (!event) {
        return;
      }
      if (Array.isArray(event.system)) {
        const hasDirective = event.system.some(
          (part) => part && typeof part.text === "string" && part.text.includes(COMPACTION_DIRECTIVE)
        );
        if (!hasDirective) {
          event.system.push({ type: "text", text: COMPACTION_DIRECTIVE });
        }
        return;
      }
      const existingSystem = event.system;
      if (typeof existingSystem === "string" && existingSystem.trim().length > 0) {
        event.system = `${existingSystem.trim()}\n\n${COMPACTION_DIRECTIVE}`;
      } else {
        event.system = COMPACTION_DIRECTIVE;
      }
    },
  };
}
