export interface CommandSegment {
  segment: string;
  operator: string;
}

export interface BashGuardOptions {
  enabled?: boolean;
}

export const WRAPPERS = new Set(["sudo", "env", "nohup", "time", "command", "builtin"]);

export function tokenizeCommand(cmd: string): string[] {
  const tokens: string[] = [];
  let current = "";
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
      escape = true;
      continue;
    }
    if (char === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
      continue;
    }
    if (char === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
      continue;
    }
    if (char && !inSingleQuote && !inDoubleQuote && /\s/.test(char)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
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
      if (char === "|" && commandStr[i + 1] === "|") {
        parts.push({ segment: current, operator: "||" });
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

export function replaceCommandToken(segment: string, target: string, replacement: string): string {
  return segment.replace(new RegExp(`\\b${target}\\b`), replacement);
}

export function evaluateCommandSegment(segment: string): { segment: string; modified: boolean } {
  let modified = false;
  const tokens = tokenizeCommand(segment);
  let idx = 0;

  while (idx < tokens.length) {
    const token = tokens[idx];
    if (!token) {
      idx++;
      continue;
    }
    if (/^[a-zA-Z_][a-zA-Z0-9_]*=/.test(token)) {
      idx++;
    } else if (WRAPPERS.has(token)) {
      idx++;
    } else if (tokens[idx - 1] === "env" && token.startsWith("-")) {
      idx++;
    } else {
      break;
    }
  }

  if (idx < tokens.length) {
    const cmdToken = tokens[idx];
    const nextToken = tokens[idx + 1];

    const isGitOrDockerRmOrGrep =
      (cmdToken === "git" || cmdToken === "docker") &&
      (nextToken === "rm" || nextToken === "grep");

    if (!isGitOrDockerRmOrGrep) {
      if (cmdToken === "rm") {
        throw new Error("Use 'trash-put' instead of 'rm'.");
      }
      if (cmdToken === "find") {
        throw new Error("Use 'fd' instead of 'find'.");
      }
      if (cmdToken === "grep") {
        segment = replaceCommandToken(segment, cmdToken, "ugrep");
        modified = true;
      } else if (cmdToken === "egrep") {
        segment = replaceCommandToken(segment, cmdToken, "ugrep -E");
        modified = true;
      } else if (cmdToken === "fgrep") {
        segment = replaceCommandToken(segment, cmdToken, "ugrep -F");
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
