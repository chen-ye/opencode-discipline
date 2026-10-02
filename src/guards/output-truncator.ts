import type { OutputTruncatorOptions } from "../types.js";
import { type ToolExecuteContext } from "./write-guard.js";

const DEFAULT_MAX_BYTES = 50_000;

export function createToolOutputTruncator(maxBytes: number = DEFAULT_MAX_BYTES, options?: OutputTruncatorOptions) {
  const limit = options?.enabled === false ? Number.POSITIVE_INFINITY : (options?.limit ?? maxBytes);

  function truncateString(str: string): string {
    const byteLength = Buffer.byteLength(str, "utf8");
    if (byteLength <= limit) {
      return str;
    }

    // Binary search or slicing to fit limit - since UTF-8 characters can be multi-byte,
    // let's slice appropriately or iterate until Buffer.byteLength <= limit - Buffer.byteLength(notice).
    const notice = `\n\n[Output truncated by guardrail: ${Math.round(limit / 1024)}KB limit exceeded]`;
    const targetLimit = limit - Buffer.byteLength(notice, "utf8");

    if (targetLimit <= 0) {
      return notice.trim();
    }

    // Approximate slice and refine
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
      if (options && options.enabled === false) {
        return;
      }
      if (context.result !== undefined) {
        context.result = truncateValue(context.result);
      }
      if (context.output !== undefined) {
        context.output = truncateValue(context.output);
      }
    },
  };
}
