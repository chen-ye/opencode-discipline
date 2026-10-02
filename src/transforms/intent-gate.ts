import { type IntentGateOptions } from "../types.js";

const DEFAULT_ULTRAWORK_DIRECTIVE = `[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]
You are operating in ULTRAWORK mode. Execute the task with rigorous discipline:
1. Deep exploration: Read all relevant code and context before making changes.
2. Relentless verification: Prove every step works with real tests or diagnostics.
3. No shortcuts: Maintain pristine code quality and strict adherence to architectural requirements.
4. Complete until done: Continue without stopping until the task is 100% complete.
`;

export interface MessageObject {
  role?: string;
  content?: string | Array<{ type: string; text?: string; [key: string]: unknown }>;
  [key: string]: unknown;
}

export function createIntentGate(options?: IntentGateOptions) {
  const enabled = options?.enabled ?? true;
  const keywords = options?.keywords || ["ultrawork", "ulw"];
  
  // Build regex for keywords with word boundaries case-insensitively
  const escapedKeywords = keywords.map((kw: string) => kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = new RegExp(`\\b(${escapedKeywords.join("|")})\\b`, "i");

  function extractAndTransform(text: string): string {
    if (!enabled) return text;
    // Check if text already has the system directive to prevent double injection
    if (text.includes("[SYSTEM DIRECTIVE: ULTRAWORK MODE ACTIVE]")) {
      return text;
    }
    if (pattern.test(text)) {
      return `${DEFAULT_ULTRAWORK_DIRECTIVE}\n${text}`;
    }
    return text;
  }

  function transformMessages(messages: unknown): unknown {
    if (!enabled) return messages;

    if (typeof messages === "string") {
      return extractAndTransform(messages);
    }

    if (Array.isArray(messages)) {
      return messages.map(msg => {
        if (typeof msg === "string") {
          return extractAndTransform(msg);
        }
        if (msg && typeof msg === "object") {
          const m = msg as MessageObject;
          // If it has content
          if (typeof m.content === "string") {
            return {
              ...m,
              content: extractAndTransform(m.content),
            };
          }
          if (Array.isArray(m.content)) {
            return {
              ...m,
              content: m.content.map(part => {
                if (part && typeof part === "object" && typeof part.text === "string") {
                  return {
                    ...part,
                    text: extractAndTransform(part.text),
                  };
                }
                return part;
              }),
            };
          }
        }
        return msg;
      });
    }

    if (messages && typeof messages === "object") {
      const m = messages as MessageObject;
      if (typeof m.content === "string") {
        return {
          ...m,
          content: extractAndTransform(m.content),
        };
      }
    }

    return messages;
  }

  return {
    enabled,
    pattern,
    chatMessage(context: { message?: unknown; parts?: unknown[]; [key: string]: unknown }) {
      if (!enabled) return;
      if (context && typeof context.message === "string") {
        context.message = extractAndTransform(context.message);
      }
      if (context && Array.isArray(context.parts)) {
        for (const part of context.parts) {
          if (part && typeof part === "object" && "text" in part) {
            const partObj = part as Record<string, unknown>;
            if (typeof partObj.text === "string") {
              partObj.text = extractAndTransform(partObj.text);
            }
          }
        }
      }
    },
    messagesTransform(messages: unknown) {
      return transformMessages(messages);
    },
    // Also support experimental.chat.messages.transform name mapping if needed
    "experimental.chat.messages.transform"(messages: unknown) {
      return transformMessages(messages);
    }
  };
}
