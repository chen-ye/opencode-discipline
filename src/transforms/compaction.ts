import { type SessionCompactingEvent } from "../types.js";
import { ACTIVE_NOTES_HEADER } from "../tools/notepad-tools.js";

export const COMPACTION_DIRECTIVE =
  "[CRITICAL POST-COMPACTION DIRECTIVE: Maintain todo discipline, continue execution of incomplete plan tasks, verify every step, and do not stop prematurely]";

export interface CompactionPreserverOptions {
  enabled?: boolean;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ACTIVE_NOTES_BLOCK_REGEX = new RegExp(
  `(?:\\n\\n)?${escapeRegExp(ACTIVE_NOTES_HEADER)}[\\s\\S]*?(?=\\n\\n\\[|$)`,
  "g"
);

export function createCompactionPreserver(options?: CompactionPreserverOptions) {
  return {
    onCompacting(event: SessionCompactingEvent, extraContext?: string) {
      if (options && options.enabled === false) {
        return;
      }
      if (!event) {
        return;
      }
      const trimmedExtra =
        typeof extraContext === "string" && extraContext.trim().length > 0
          ? extraContext.trim()
          : undefined;

      if (Array.isArray(event.system)) {
        const hasDirective = event.system.some(
          (part) => part && typeof part.text === "string" && part.text.includes(COMPACTION_DIRECTIVE)
        );
        if (!hasDirective) {
          event.system.push({ type: "text", text: COMPACTION_DIRECTIVE });
        }

        const existingNoteIdx = event.system.findIndex(
          (part) => part && typeof part.text === "string" && part.text.includes(ACTIVE_NOTES_HEADER)
        );
        if (existingNoteIdx >= 0) {
          if (trimmedExtra) {
            event.system[existingNoteIdx]!.text = trimmedExtra;
          } else {
            event.system.splice(existingNoteIdx, 1);
          }
        } else if (trimmedExtra) {
          event.system.push({ type: "text", text: trimmedExtra });
        }
        return;
      }

      let text = typeof event.system === "string" ? event.system.trim() : "";
      text = text.replace(ACTIVE_NOTES_BLOCK_REGEX, "").trim();

      const parts: string[] = [];
      if (text.length > 0) {
        parts.push(text);
      }
      if (!text.includes(COMPACTION_DIRECTIVE)) {
        parts.push(COMPACTION_DIRECTIVE);
      }
      if (trimmedExtra) {
        parts.push(trimmedExtra);
      }
      event.system = parts.join("\n\n");
    },
  };
}
