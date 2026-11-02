import type { OutputTruncatorOptions } from "../types.js";
import { type ToolExecuteContext } from "./write-guard.js";

const DEFAULT_MAX_BYTES = 50_000;

export function transformToolResultText(
  result: unknown,
  transform: (text: string) => string
): { result: unknown; changed: boolean } {
  let changed = false;
  const apply = (text: string): string => {
    const next = transform(text);
    if (next !== text) changed = true;
    return next;
  };

  if (typeof result === "string") {
    return { result: apply(result), changed };
  }
  if (!result || typeof result !== "object") {
    return { result, changed: false };
  }

  const rec = result as Record<string, unknown>;
  if (typeof rec.content === "string") {
    rec.content = apply(rec.content);
  } else if (Array.isArray(rec.content)) {
    for (const item of rec.content) {
      if (item && typeof item === "object") {
        const part = item as Record<string, unknown>;
        if (typeof part.text === "string") {
          part.text = apply(part.text);
        }
      }
    }
  }
  if (rec.output && typeof rec.output === "object") {
    const out = rec.output as Record<string, unknown>;
    if (typeof out.content === "string") {
      out.content = apply(out.content);
    }
  }
  return { result, changed };
}

export function createToolOutputTruncator(maxBytes: number = DEFAULT_MAX_BYTES, options?: OutputTruncatorOptions) {
  const limit = options?.enabled === false ? Number.POSITIVE_INFINITY : (options?.limit ?? maxBytes);

  function truncateString(str: string): string {
    const byteLength = Buffer.byteLength(str, "utf8");
    if (byteLength <= limit) {
      return str;
    }

    const notice = `\n\n[Output truncated by guardrail: ${Math.round(limit / 1024)}KB limit exceeded]`;
    const targetLimit = limit - Buffer.byteLength(notice, "utf8");

    if (targetLimit <= 0) {
      return notice.trim();
    }

    let low = 0;
    let high = str.length;
    let bestSlice = "";

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const sub = str.slice(0, mid);
      if (Buffer.byteLength(sub, "utf8") <= targetLimit) {
        bestSlice = sub;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    return bestSlice + notice;
  }

  function truncateValue(value: unknown): unknown {
    if (typeof value === "string") {
      return truncateString(value);
    }
    if (Array.isArray(value)) {
      return value.map((item) => truncateValue(item));
    }
    if (value !== null && typeof value === "object") {
      const rec = value as Record<string, unknown>;
      for (const [k, v] of Object.entries(rec)) {
        if (k === "content" || k === "output" || k === "text" || typeof v === "string" || Array.isArray(v)) {
          try {
            rec[k] = truncateValue(v);
          } catch {}
        }
      }
      return rec;
    }
    return value;
  }

  return {
    truncateString,
    truncateValue,
    afterToolExecute(context: ToolExecuteContext) {
      if (options?.enabled === false) {
        return;
      }
      const sameRef = context.output === context.result;
      if (context.result !== undefined) {
        context.result = truncateValue(context.result);
      }
      if (context.output !== undefined) {
        context.output = sameRef ? context.result : truncateValue(context.output);
      }
    },
  };
}
