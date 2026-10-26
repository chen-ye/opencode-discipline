import { GuardViolationError, type CodeModeGuardOptions } from "../types.js";

interface JsToken {
  type: "ident" | "string" | "template_String" | "punct" | "other";
  value: string;
}

const DEFAULT_ALLOWED_METHODS = new Set(["GET", "HEAD"]);

const REGEX_PRECEDING_PUNCT = new Set([
  "(",
  ",",
  "=",
  ":",
  "[",
  "!",
  "&",
  "|",
  "?",
  "{",
  "}",
  ";",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
  "^",
  "~",
  "=>",
  "==",
  "===",
  "!=",
  "!==",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "...",
]);

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "delete",
  "void",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "await",
  "yield",
]);

function canStartRegexLiteral(prev: JsToken | undefined): boolean {
  if (!prev) return true;
  if (prev.type === "punct") {
    return REGEX_PRECEDING_PUNCT.has(prev.value);
  }
  if (prev.type === "ident") {
    return REGEX_PRECEDING_KEYWORDS.has(prev.value);
  }
  return false;
}

/**
 * Tokenizes JavaScript source code while stripping comments and preserving
 * string literals, template literals (flattening `${...}` expressions into tokens),
 * identifiers, and punctuation.
 */
export function tokenizeJsCode(code: string): JsToken[] {
  const tokens: JsToken[] = [];
  let i = 0;
  const n = code.length;
  // Stack tracks brace depth inside template literal `${ ... }` interpolations
  const templateBraceStack: number[] = [];
  let braceDepth = 0;

  const consumeTemplateChunk = (startIdx: number): number => {
    let idx = startIdx;
    let hasInterpolation = false;
    let rawContent = "";

    while (idx < n) {
      const ch = code[idx];
      if (ch === "\\") {
        rawContent += code.slice(idx, idx + 2);
        idx += 2;
        continue;
      }
      if (ch === "$" && code[idx + 1] === "{") {
        hasInterpolation = true;
        tokens.push({ type: "template_String", value: rawContent });
        tokens.push({ type: "punct", value: "(" });
        templateBraceStack.push(braceDepth);
        idx += 2;
        return idx;
      }
      if (ch === "`") {
        tokens.push({
          type: hasInterpolation ? "template_String" : "string",
          value: `\`${rawContent}\``,
        });
        return idx + 1;
      }
      rawContent += ch;
      idx++;
    }

    tokens.push({ type: "template_String", value: rawContent });
    return idx;
  };

  while (i < n) {
    const ch = code[i];
    if (!ch) break;

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Single-line comment
    if (ch === "/" && code[i + 1] === "/") {
      i += 2;
      while (i < n && code[i] !== "\n") {
        i++;
      }
      continue;
    }

    // Multi-line comment
    if (ch === "/" && code[i + 1] === "*") {
      i += 2;
      while (i < n && !(code[i] === "*" && code[i + 1] === "/")) {
        i++;
      }
      i += 2;
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let strVal = quote;
      i++;
      while (i < n) {
        const c = code[i];
        if (!c) break;
        if (c === "\\") {
          strVal += code.slice(i, i + 2);
          i += 2;
          continue;
        }
        strVal += c;
        i++;
        if (c === quote) break;
      }
      tokens.push({ type: "string", value: strVal });
      continue;
    }

    // Template literal start
    if (ch === "`") {
      i = consumeTemplateChunk(i + 1);
      continue;
    }

    // Closing brace of a template literal `${ ... }` interpolation
    if (
      ch === "}" &&
      templateBraceStack.length > 0 &&
      braceDepth === templateBraceStack[templateBraceStack.length - 1]
    ) {
      templateBraceStack.pop();
      tokens.push({ type: "punct", value: ")" });
      i = consumeTemplateChunk(i + 1);
      continue;
    }

    // Regex literal
    if (ch === "/" && canStartRegexLiteral(tokens[tokens.length - 1])) {
      let idx = i + 1;
      let inCharClass = false;
      while (idx < n) {
        const c = code[idx];
        if (!c || c === "\n") break;
        if (c === "\\") {
          idx += 2;
          continue;
        }
        if (c === "[") {
          inCharClass = true;
        } else if (c === "]") {
          inCharClass = false;
        } else if (c === "/" && !inCharClass) {
          idx++;
          while (idx < n && /[a-zA-Z]/.test(code[idx] || "")) {
            idx++;
          }
          tokens.push({ type: "other", value: code.slice(i, idx) });
          i = idx;
          break;
        }
        idx++;
      }
      if (i === idx) {
        continue;
      }
    }

    // Identifiers
    if (/[a-zA-Z_$]/.test(ch)) {
      let ident = ch;
      i++;
      while (i < n && /[a-zA-Z0-9_$]/.test(code[i] || "")) {
        ident += code[i];
        i++;
      }
      tokens.push({ type: "ident", value: ident });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      let num = ch;
      i++;
      while (i < n && /[0-9a-fA-FxXoObB._eE+-]/.test(code[i] || "")) {
        num += code[i];
        i++;
      }
      tokens.push({ type: "other", value: num });
      continue;
    }

    // Multi-char punctuation
    const threeChar = code.slice(i, i + 3);
    if (threeChar === "..." || threeChar === "===" || threeChar === "!==") {
      tokens.push({ type: "punct", value: threeChar });
      i += 3;
      continue;
    }

    const twoChar = code.slice(i, i + 2);
    if (
      twoChar === "?." ||
      twoChar === "=>" ||
      twoChar === "==" ||
      twoChar === "!=" ||
      twoChar === "<=" ||
      twoChar === ">=" ||
      twoChar === "&&" ||
      twoChar === "||" ||
      twoChar === "??"
    ) {
      tokens.push({ type: "punct", value: twoChar });
      i += 2;
      continue;
    }

    if (ch === "{") braceDepth++;
    if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);

    tokens.push({ type: "punct", value: ch });
    i++;
  }

  return tokens;
}

function unquoteStringToken(token: JsToken): string | null {
  if (token.type !== "string") return null;
  const v = token.value;
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")) || (v.startsWith("`") && v.endsWith("`")))) {
    return v.slice(1, -1);
  }
  return null;
}

function splitTopLevelItems(tokens: JsToken[]): JsToken[][] {
  const items: JsToken[][] = [];
  let current: JsToken[] = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;

  for (const tok of tokens) {
    if (tok.type === "punct") {
      if (tok.value === "(") parenDepth++;
      else if (tok.value === ")") parenDepth = Math.max(0, parenDepth - 1);
      else if (tok.value === "{") braceDepth++;
      else if (tok.value === "}") braceDepth = Math.max(0, braceDepth - 1);
      else if (tok.value === "[") bracketDepth++;
      else if (tok.value === "]") bracketDepth = Math.max(0, bracketDepth - 1);
      else if (tok.value === "," && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
        if (current.length > 0) items.push(current);
        current = [];
        continue;
      }
    }
    current.push(tok);
  }

  if (current.length > 0) {
    items.push(current);
  }
  return items;
}

function isBalancedObjectLiteral(tokens: JsToken[]): boolean {
  if (tokens.length < 2) return false;
  const first = tokens[0];
  const last = tokens[tokens.length - 1];
  if (!first || !last || first.type !== "punct" || first.value !== "{" || last.type !== "punct" || last.value !== "}") {
    return false;
  }
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok?.type === "punct") {
      if (tok.value === "{") depth++;
      else if (tok.value === "}") {
        depth--;
        if (depth === 0 && i !== tokens.length - 1) {
          return false;
        }
      }
    }
  }
  return depth === 0;
}

/**
 * Statically verifies that all `fetch()` usages inside a Code Mode script are
 * strictly read-only (`GET` or `HEAD`, with no request `body` and no dynamic option aliasing).
 */
export function inspectCodeModeFetch(
  code: string,
  allowedMethods: ReadonlySet<string> = DEFAULT_ALLOWED_METHODS
): { ok: true } | { ok: false; reason: string } {
  if (!code || !code.includes("fetch")) {
    return { ok: true };
  }

  const tokens = tokenizeJsCode(code);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok || tok.type !== "ident" || tok.value !== "fetch") {
      continue;
    }

    const prev = tokens[i - 1];
    const prevPrev = tokens[i - 2];

    // Ignore object property definitions `{ fetch: ... }` or member accesses `customObj.fetch(...)`
    // unless the receiver is `globalThis` / `window` / `self`.
    if (prev?.type === "punct" && (prev.value === "." || prev.value === "?.")) {
      const receiver = prevPrev?.type === "ident" ? prevPrev.value : "";
      if (receiver !== "globalThis" && receiver !== "window" && receiver !== "self") {
        continue;
      }
    }

    const next = tokens[i + 1];
    if (next?.type === "punct" && next.value === ":") {
      // Property key in an object literal `{ fetch: ... }` — unless it's destructuring `const { fetch: f } = ...`
      continue;
    }

    // Must be called directly as `fetch(...)` or `fetch?.(...)`
    let openParenIdx = i + 1;
    if (next?.type === "punct" && next.value === "?.") {
      openParenIdx = i + 2;
    }

    const openParen = tokens[openParenIdx];
    if (!openParen || openParen.type !== "punct" || openParen.value !== "(") {
      return {
        ok: false,
        reason:
          "Safety Violation: Aliasing or referencing Code Mode fetch as a value is prohibited. Call fetch(url, options) directly so read-only HTTP semantics can be verified.",
      };
    }

    // Find matching closing `)` for `fetch(`
    let parenDepth = 1;
    let closeParenIdx = openParenIdx + 1;
    while (closeParenIdx < tokens.length && parenDepth > 0) {
      const t = tokens[closeParenIdx];
      if (t?.type === "punct") {
        if (t.value === "(") parenDepth++;
        else if (t.value === ")") parenDepth--;
      }
      if (parenDepth > 0) {
        closeParenIdx++;
      }
    }

    if (parenDepth !== 0) {
      return {
        ok: false,
        reason: "Safety Violation: Unbalanced parentheses in Code Mode fetch() invocation.",
      };
    }

    const callArgTokens = tokens.slice(openParenIdx + 1, closeParenIdx);
    const args = splitTopLevelItems(callArgTokens);

    for (const arg of args) {
      if (arg[0]?.type === "punct" && arg[0].value === "...") {
        return {
          ok: false,
          reason:
            "Safety Violation: Spread arguments in Code Mode fetch(...args) are prohibited. Pass url and inline read-only options explicitly.",
        };
      }
    }

    if (args.length >= 2) {
      const initTokens = args[1] || [];
      const isNilLiteral =
        initTokens.length === 1 &&
        initTokens[0]?.type === "ident" &&
        (initTokens[0].value === "undefined" || initTokens[0].value === "null");

      if (!isNilLiteral) {
        if (!isBalancedObjectLiteral(initTokens)) {
          return {
            ok: false,
            reason:
              "Safety Violation: Code Mode fetch() options must be an inline object literal (e.g. fetch(url, { headers: ... })) so read-only GET/HEAD semantics can be verified.",
          };
        }

        const innerInitTokens = initTokens.slice(1, -1);
        const props = splitTopLevelItems(innerInitTokens);

        for (const prop of props) {
          const firstPropTok = prop[0];
          if (!firstPropTok) continue;

          if (firstPropTok.type === "punct" && firstPropTok.value === "...") {
            return {
              ok: false,
              reason:
                "Safety Violation: Object spread in Code Mode fetch() options is prohibited. Specify read-only options inline.",
            };
          }

          if (firstPropTok.type === "punct" && firstPropTok.value === "[") {
            return {
              ok: false,
              reason: "Safety Violation: Computed property keys in Code Mode fetch() options are prohibited.",
            };
          }

          const keyName =
            firstPropTok.type === "ident"
              ? firstPropTok.value
              : unquoteStringToken(firstPropTok);

          if (!keyName) continue;

          const colonTok = prop[1];
          const isColonKeyVal = colonTok?.type === "punct" && colonTok.value === ":";

          if (!isColonKeyVal) {
            if (keyName === "method" || keyName === "body") {
              return {
                ok: false,
                reason: `Safety Violation: Shorthand or dynamic '${keyName}' property in Code Mode fetch() options is prohibited.`,
              };
            }
            continue;
          }

          const valTokens = prop.slice(2);

          if (keyName === "body") {
            const isBodyNil =
              valTokens.length === 1 &&
              valTokens[0]?.type === "ident" &&
              (valTokens[0].value === "undefined" || valTokens[0].value === "null");
            if (!isBodyNil) {
              return {
                ok: false,
                reason:
                  "Safety Violation: Code Mode fetch() does not permit a request 'body'. State-mutating HTTP requests must use the shell tool (curl/gh) to undergo user permission review.",
              };
            }
          }

          if (keyName === "method") {
            const methodToken = valTokens.length === 1 ? valTokens[0] : undefined;
            const literalMethod = methodToken ? unquoteStringToken(methodToken) : null;
            const normalizedMethod = literalMethod ? literalMethod.trim().toUpperCase() : null;

            if (!normalizedMethod || !allowedMethods.has(normalizedMethod)) {
              const foundDesc = valTokens.map((t) => t.value).join("") || "empty";
              return {
                ok: false,
                reason: `Safety Violation: Code Mode fetch() only permits read-only GET/HEAD requests (found method: ${foundDesc}). State-mutating HTTP requests (POST, PUT, PATCH, DELETE) must use the shell tool (curl/gh) to undergo user permission review.`,
              };
            }
          }
        }
      }
    }
  }

  return { ok: true };
}

export function createCodeModeGuard(options?: CodeModeGuardOptions) {
  const enabled = options?.enabled ?? true;
  const allowedMethods = options?.allowedMethods
    ? new Set(options.allowedMethods.map((m) => m.toUpperCase()))
    : DEFAULT_ALLOWED_METHODS;

  return {
    beforeToolExecute(context: { tool: string; args?: Record<string, unknown> }) {
      if (!enabled) return;

      if (context.tool.toLowerCase() !== "execute") {
        return;
      }

      const code = context.args?.code;
      if (typeof code !== "string") {
        return;
      }

      const inspection = inspectCodeModeFetch(code, allowedMethods);
      if (!inspection.ok) {
        throw new GuardViolationError(inspection.reason, {
          tool: context.tool,
        });
      }
    },
  };
}
