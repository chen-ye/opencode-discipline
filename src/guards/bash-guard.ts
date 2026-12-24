import { GuardViolationError } from "../types.js";

export interface CommandSegment {
  segment: string;
  operator: string;
}

export interface BashGuardOptions {
  enabled?: boolean;
}

export const WRAPPERS = new Set(["sudo", "env", "nohup", "time", "command", "builtin"]);

const ENV_VALUE_FLAGS = new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"]);
const ENV_COMBINED_VALUE_FLAG_RE = /^-[i0v]+[uCS]$/;
const SUDO_VALUE_FLAGS = new Set([
  "-u", "--user",
  "-g", "--group",
  "-h", "--host",
  "-p", "--prompt",
  "-r", "--role",
  "-t", "--type",
  "-C", "--close-from",
  "-D", "--chdir",
  "-R", "--chroot",
  "-T", "--command-timeout",
  "-U", "--other-user",
]);
const SUDO_COMBINED_VALUE_FLAG_RE = /^-[EHnbiskKPABNVvle]+[ughprCDRTU]$/;

interface TokenSpan {
  value: string;
  start: number;
  end: number;
}

function tokenizeWithSpans(cmd: string): TokenSpan[] {
  const tokens: TokenSpan[] = [];
  let current = "";
  let start = -1;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let escape = false;

  for (let i = 0; i < cmd.length; i++) {
    const char = cmd[i];
    if (escape) {
      current += char;
      escape = false;
      continue;
    }
    if (char === "\\" && !inSingleQuote) {
      if (start === -1) start = i;
      escape = true;
      continue;
    }
    if (char === "'" && !inDoubleQuote) {
      if (start === -1) start = i;
      inSingleQuote = !inSingleQuote;
      continue;
    }
    if (char === '"' && !inSingleQuote) {
      if (start === -1) start = i;
      inDoubleQuote = !inDoubleQuote;
      continue;
    }
    if (char && !inSingleQuote && !inDoubleQuote && /\s/.test(char)) {
      if (start !== -1) {
        tokens.push({ value: current, start, end: i });
        current = "";
        start = -1;
      }
      continue;
    }
    if (start === -1) start = i;
    current += char;
  }
  if (start !== -1) {
    tokens.push({ value: current, start, end: cmd.length });
  }
  return tokens;
}

export function tokenizeCommand(cmd: string): string[] {
  return tokenizeWithSpans(cmd).map((token) => token.value);
}

interface ResolvedCommand {
  cmdIndex: number;
  envSplitPayloads: string[];
}

const MAX_ENV_SPLIT_DEPTH = 8;

function resolveCommandSegment(tokens: ReadonlyArray<TokenSpan>): ResolvedCommand {
  let idx = 0;
  let activeWrapper: string | null = null;
  let wrapperEndedOptions = false;
  const envSplitPayloads: string[] = [];

  while (idx < tokens.length) {
    const token = tokens[idx]?.value;
    if (!token) {
      idx++;
      continue;
    }
    if (
      /^[a-zA-Z_][a-zA-Z0-9_]*=/.test(token) &&
      (!activeWrapper || activeWrapper === "env" || activeWrapper === "sudo")
    ) {
      idx++;
      continue;
    }
    if (
      (activeWrapper === "env" ||
        activeWrapper === "sudo" ||
        activeWrapper === "command" ||
        activeWrapper === "time") &&
      !wrapperEndedOptions &&
      token === "--"
    ) {
      wrapperEndedOptions = true;
      idx++;
      continue;
    }
    if (activeWrapper === "env" && !wrapperEndedOptions && token === "-") {
      idx++;
      continue;
    }
    if (activeWrapper === "command" && !wrapperEndedOptions && token.startsWith("-") && token !== "-") {
      if (/^-[pVv]+$/.test(token)) {
        if (token.includes("v") || token.includes("V")) {
          return { cmdIndex: -1, envSplitPayloads };
        }
        idx++;
        continue;
      }
      break;
    }
    if (activeWrapper === "time" && !wrapperEndedOptions && token === "-p") {
      idx++;
      continue;
    }
    if (
      (activeWrapper === "env" || activeWrapper === "sudo") &&
      !wrapperEndedOptions &&
      token.startsWith("-") &&
      token !== "-"
    ) {
      if (activeWrapper === "env") {
        if (token === "-S" || token === "--split-string") {
          const payload = tokens[idx + 1]?.value;
          if (payload !== undefined) {
            envSplitPayloads.push(payload);
          }
          idx += 2;
          continue;
        }
        if (token.startsWith("--split-string=")) {
          envSplitPayloads.push(token.slice("--split-string=".length));
          idx++;
          continue;
        }
        if (token.startsWith("-S") && token.length > 2) {
          envSplitPayloads.push(token.slice(2));
          idx++;
          continue;
        }
        if (ENV_COMBINED_VALUE_FLAG_RE.test(token)) {
          if (token.endsWith("S")) {
            const payload = tokens[idx + 1]?.value;
            if (payload !== undefined) {
              envSplitPayloads.push(payload);
            }
          }
          idx += 2;
          continue;
        }
        if (ENV_VALUE_FLAGS.has(token)) {
          idx += 2;
          continue;
        }
      }
      if (
        activeWrapper === "sudo" &&
        (SUDO_VALUE_FLAGS.has(token) || SUDO_COMBINED_VALUE_FLAG_RE.test(token))
      ) {
        idx += 2;
        continue;
      }
      idx++;
      continue;
    }
    if (WRAPPERS.has(token)) {
      activeWrapper = token;
      wrapperEndedOptions = false;
      idx++;
      continue;
    }
    break;
  }

  return { cmdIndex: idx < tokens.length ? idx : -1, envSplitPayloads };
}

export function splitCommandSegments(commandStr: string): CommandSegment[] {
  const parts: CommandSegment[] = [];
  let current = "";
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let escape = false;

  for (let i = 0; i < commandStr.length; i++) {
    const char = commandStr[i];
    if (escape) {
      current += char;
      escape = false;
      continue;
    }
    if (char === "\\" && !inSingleQuote) {
      escape = true;
      current += char;
      continue;
    }
    if (char === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
      current += char;
      continue;
    }
    if (char === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
      current += char;
      continue;
    }

    if (!inSingleQuote && !inDoubleQuote) {
      if (char === "\n") {
        parts.push({ segment: current, operator: "\n" });
        current = "";
        continue;
      }
      if (char === ";") {
        parts.push({ segment: current, operator: ";" });
        current = "";
        continue;
      }
      if (char === "&" && commandStr[i + 1] === "&") {
        parts.push({ segment: current, operator: "&&" });
        current = "";
        i++;
        continue;
      }
      if (
        char === "&" &&
        commandStr[i - 1] !== ">" &&
        commandStr[i - 1] !== "<" &&
        commandStr[i + 1] !== ">"
      ) {
        parts.push({ segment: current, operator: "&" });
        current = "";
        continue;
      }
      if (char === "|" && commandStr[i + 1] === "|") {
        parts.push({ segment: current, operator: "||" });
        current = "";
        i++;
        continue;
      }
      if (char === "|" && commandStr[i + 1] === "&") {
        parts.push({ segment: current, operator: "|&" });
        current = "";
        i++;
        continue;
      }
      if (char === "|") {
        parts.push({ segment: current, operator: "|" });
        current = "";
        continue;
      }
    }

    current += char;
  }
  parts.push({ segment: current, operator: "" });
  return parts;
}

export function evaluateCommandSegment(
  segment: string,
  depth = 0
): { segment: string; modified: boolean } {
  let modified = false;
  const spans = tokenizeWithSpans(segment);
  const { cmdIndex: idx, envSplitPayloads } = resolveCommandSegment(spans);

  if (depth < MAX_ENV_SPLIT_DEPTH) {
    for (const payload of envSplitPayloads) {
      evaluateCommandSegment(payload, depth + 1);
    }
  }

  if (idx !== -1) {
    const cmdSpan = spans[idx]!;
    const cmdToken = cmdSpan.value;
    const nextToken = spans[idx + 1]?.value;

    const isGitOrDockerRmOrGrep =
      (cmdToken === "git" || cmdToken === "docker") &&
      (nextToken === "rm" || nextToken === "grep");

    if (!isGitOrDockerRmOrGrep) {
      if (cmdToken === "rm") {
        throw new GuardViolationError("Use 'trash-put' instead of 'rm'.");
      }
      if (cmdToken === "find") {
        throw new GuardViolationError("Use 'fd' instead of 'find'.");
      }
      if (cmdToken === "grep") {
        segment = segment.slice(0, cmdSpan.start) + "ugrep" + segment.slice(cmdSpan.end);
        modified = true;
      } else if (cmdToken === "egrep") {
        segment = segment.slice(0, cmdSpan.start) + "ugrep -E" + segment.slice(cmdSpan.end);
        modified = true;
      } else if (cmdToken === "fgrep") {
        segment = segment.slice(0, cmdSpan.start) + "ugrep -F" + segment.slice(cmdSpan.end);
        modified = true;
      }
    }
  }

  return { segment, modified };
}

export function transformCommand(rawCommand: string): { command: string; modified: boolean } {
  const segments = splitCommandSegments(rawCommand);
  let modified = false;
  const newSegments: string[] = [];

  for (let { segment, operator } of segments) {
    const trimmed = segment.trim();
    if (!trimmed) {
      newSegments.push(segment + (operator ? (operator === "\n" ? "\n" : " " + operator + " ") : ""));
      continue;
    }

    const evaluated = evaluateCommandSegment(segment);
    if (evaluated.modified) {
      segment = evaluated.segment;
      modified = true;
    }

    const opSuffix = operator ? (operator === "\n" ? "\n" : ` ${operator} `) : "";
    newSegments.push(segment + opSuffix);
  }

  return {
    command: newSegments.join(""),
    modified,
  };
}

export function createBashGuard(options?: BashGuardOptions) {
  const enabled = options?.enabled ?? true;

  return {
    beforeToolExecute(context: { tool: string; args: Record<string, unknown> }) {
      if (!enabled) return;

      const toolLower = context.tool.toLowerCase();
      if ((toolLower === "bash" || toolLower === "shell") && typeof context.args?.command === "string") {
        const rawCommand = context.args.command;
        const result = transformCommand(rawCommand);
        if (result.modified) {
          context.args.command = result.command;
        }
      }
    },
  };
}
