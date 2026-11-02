import { transformToolResultText } from "./output-truncator.js";

export const JSON_ERROR_PATTERNS = [
  /json parse error/i,
  /failed to parse json/i,
  /invalid json/i,
  /malformed json/i,
  /unexpected end of json input/i,
  /syntaxerror:\s*unexpected token.*json/i,
  /json[^\n]*expected '\}'/i,
  /json[^\n]*unexpected eof/i,
];

export const JSON_ERROR_REMINDER = `
[JSON PARSE ERROR - IMMEDIATE ACTION REQUIRED]
The tool call arguments contained malformed JSON syntax.
STOP and do this NOW:
1. Review the error message and compare what was expected vs what was sent.
2. Correct syntax errors (unescaped quotes, missing braces/brackets, trailing commas).
3. Re-issue the tool call with valid JSON. Do NOT repeat the exact same invalid call.
`;

export function createJsonErrorRecovery() {
  return {
    afterToolExecute(context: { tool: string; result?: unknown }) {
      const { result, changed } = transformToolResultText(context.result, (text) => {
        if (
          text.includes("[JSON PARSE ERROR - IMMEDIATE ACTION REQUIRED]") ||
          !JSON_ERROR_PATTERNS.some((pat) => pat.test(text))
        ) {
          return text;
        }
        return `${text}\n${JSON_ERROR_REMINDER}`;
      });
      if (changed) {
        context.result = result;
      }
    },
  };
}
