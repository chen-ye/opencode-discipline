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
    const textParts: Array<Record<string, unknown> & { text: string }> = [];
    for (const item of rec.content) {
      if (item && typeof item === "object") {
        const part = item as Record<string, unknown>;
        if ((part.type === undefined || part.type === "text") && typeof part.text === "string") {
          textParts.push(part as Record<string, unknown> & { text: string });
        }
      }
    }
    if (textParts.length > 0) {
      const combined = textParts.map((part) => part.text).join("\n");
      const next = transform(combined);
      if (next !== combined) {
        changed = true;
        if (next.startsWith(combined)) {
          const appended = next.slice(combined.length).replace(/^\n+/, "");
          if (appended.length > 0) {
            rec.content.push({ type: "text", text: appended });
          }
        } else {
          const last = textParts[textParts.length - 1]!;
          last.text = next;
        }
      }
    }
  } else if (rec.output && typeof rec.output === "object") {
    const outRec = rec.output as Record<string, unknown>;
    if (typeof outRec.content === "string") {
      outRec.content = apply(outRec.content);
    }
  }
  return { result, changed };
}
