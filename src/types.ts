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

export interface OpenCodeV2Context extends PluginContext {
  location?: { directory?: string; worktree?: string } | undefined;
  directory?: string | undefined;
  worktree?: string | undefined;
  client?: OpencodeClient | undefined;
  tool?: {
    hook: (name: "execute.before" | "execute.after", fn: (event: OpenCodeToolHookEvent) => Promise<void>) => Promise<void>;
    transform?: (fn: (tools: { add: (tool: unknown) => void }) => void) => Promise<void>;
  } | undefined;
}

export type CategoryModelMap = Record<AgentCategory, string>;
export interface PluginConfig {
  writeGuardEnabled?: boolean;
  outputTruncatorLimit?: number;
  prometheusRestriction?: boolean;
  intentGateEnabled?: boolean;
  boulderContinuationEnabled?: boolean;
  bashGuardEnabled?: boolean;
  categoryModels?: CategoryModelMap;
}

export interface DelegateTaskArgs {
  category?: LooseAgentCategory;
  subagent_type?: string;
  prompt: string;
  skills?: string[];
  description?: string;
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

export interface BoulderContinuationOptions {
  enabled?: boolean;
  stateDir?: string;
}
