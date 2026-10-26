import type { PluginContext } from "@opencode-ai/plugin/v2/promise";
import type { OpencodeClient } from "@opencode-ai/sdk";

export type AgentCategory = "quick" | "deep" | "ultrabrain" | "visual" | "unspecified-low" | "unspecified-high" | "artistry";

export type LooseAgentCategory = AgentCategory | (string & {});

export interface OpenCodeToolHookEvent {
  tool: string;
  sessionID: string;
  agent?: string;
  messageID?: string;
  id?: string;
  callID?: string;
  input?: Record<string, unknown>;
  args?: Record<string, unknown>;
  output?: unknown;
  status?: string;
  result?: {
    output?: { content?: string; [key: string]: unknown };
    content?: Array<{ type: string; text?: string; [key: string]: unknown }>;
    [key: string]: unknown;
  };
  warning?: string;
}

export interface OpenCodeV2ToolDefinition {
  name: string;
  description: string;
  input: unknown;
  options?: {
    codemode?: boolean;
    namespace?: string;
    permission?: string;
  };
  execute: (input: unknown, context?: unknown) => Promise<unknown>;
}

export interface OpenCodeV2Context extends PluginContext {
  location?: { directory?: string; worktree?: string } | undefined;
  directory?: string | undefined;
  worktree?: string | undefined;
  client?: OpencodeClient | undefined;
  session?: {
    hook?: (
      name: "context" | "prompt" | "compaction",
      fn: (event: Record<string, unknown>) => Promise<void> | void
    ) => Promise<unknown>;
    get?: (input: { sessionID: string }) => Promise<unknown>;
    prompt?: (input: {
      sessionID: string;
      text: string;
      delivery?: "steer" | "queue";
      resume?: boolean;
    }) => Promise<unknown>;
    interrupt?: (input: { sessionID: string; resume?: boolean }) => Promise<unknown>;
    background?: (input: { sessionID: string }) => Promise<unknown>;
    switchModel?: (input: {
      sessionID: string;
      model: { id: string; providerID: string; variant?: string };
    }) => Promise<unknown>;
    [key: string]: unknown;
  } | undefined;
  tool?: {
    hook: (name: "execute.before" | "execute.after", fn: (event: OpenCodeToolHookEvent) => Promise<void>) => Promise<void>;
    transform?: (
      fn: (tools: {
        add: (tool: OpenCodeV2ToolDefinition) => void;
        update?: (
          id: string,
          fn: (tool: {
            description: string;
            execute?: (input: unknown, context?: unknown) => Promise<unknown>;
            [key: string]: unknown;
          }) => void
        ) => void;
        get?: (id: string) => {
          description?: string;
          execute?: (input: unknown, context?: unknown) => Promise<unknown>;
        } | undefined;
      }) => void
    ) => Promise<unknown>;
  } | undefined;
}

export type CategoryModelMap = Record<AgentCategory, string>;
export interface PluginConfig {
  writeGuardEnabled?: boolean;
  notepadGuardEnabled?: boolean;
  outputTruncatorLimit?: number;
  prometheusRestriction?: boolean;
  intentGateEnabled?: boolean;
  bashGuardEnabled?: boolean;
  codeModeGuardEnabled?: boolean;
  autoBackgroundMs?: number;
  categoryModels?: CategoryModelMap;
}

export interface NotepadGuardOptions {
  enabled?: boolean;
  notepadDirs?: string[];
}

export interface CodeModeGuardOptions {
  enabled?: boolean;
  allowedMethods?: string[];
}

export interface DelegateTaskArgs {
  category?: LooseAgentCategory;
  subagent_type?: string;
  prompt: string;
  skills?: string[];
  description?: string;
  background?: boolean;
  run_in_background?: boolean;
  wait_ms_before_async?: number;
  session_id?: string;
  sessionID?: string;
}

export class GuardViolationError extends Error {
  public override name = "GuardViolationError";

  constructor(message: string, public readonly details?: Record<string, unknown>) {
    super(message);
    Object.setPrototypeOf(this, GuardViolationError.prototype);
  }
}

export interface WriteGuardOptions {
  enabled?: boolean;
  allowedPaths?: string[];
  blockedPaths?: string[];
}

export interface OutputTruncatorOptions {
  enabled?: boolean;
  limit?: number;
}

export interface PrometheusRestrictionOptions {
  enabled?: boolean;
  allowedExtensions?: string[];
}

export interface IntentGateOptions {
  enabled?: boolean;
  keywords?: string[];
}

export interface SessionCompactingEvent {
  sessionID: string;
  system?: string;
  [key: string]: unknown;
}
