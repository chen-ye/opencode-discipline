import type { PluginContext } from "@opencode-ai/plugin/v2/promise";
import type { OpencodeClient } from "@opencode-ai/sdk";

export type BuiltinRoutingCategoryId = "trivial" | "research" | "implement" | "hard";

export type RoutingCategoryId = BuiltinRoutingCategoryId | (string & {});

export type AgentCategory = RoutingCategoryId;

export interface OpenChamberModelRef {
  readonly providerID: string;
  readonly modelID: string;
  readonly variant?: string | undefined;
}

export interface RoutingCategory {
  readonly id: RoutingCategoryId;
  readonly builtin: boolean;
  readonly name: string;
  readonly description: string;
  readonly model: OpenChamberModelRef | null;
  readonly agent?: string | undefined;
}

export interface EffectiveRoutingConfig {
  readonly enabled: boolean;
  readonly fallback: OpenChamberModelRef | null;
  readonly categories: ReadonlyArray<RoutingCategory>;
}

export interface OpenCodeToolHookEvent {
  tool: string;
  sessionID: string;
  agent?: string | undefined;
  messageID?: string | undefined;
  id?: string | undefined;
  callID?: string | undefined;
  input?: Record<string, unknown> | undefined;
  args?: Record<string, unknown> | undefined;
  output?: unknown;
  status?: string | undefined;
  error?: unknown;
  result?:
    | string
    | {
        output?: { content?: string; [key: string]: unknown };
        content?: string | Array<{ type: string; text?: string; [key: string]: unknown }>;
        [key: string]: unknown;
      }
    | undefined;
  warning?: string | undefined;
}

export interface OpenCodeV2ToolDefinition {
  name: string;
  description: string;
  input: unknown;
  options?: {
    codemode?: boolean | undefined;
    namespace?: string | undefined;
    permission?: string | undefined;
  } | undefined;
  execute: (input: unknown, context?: unknown) => Promise<unknown>;
}

export interface BackgroundCapableClient {
  session?: {
    background?: (input: { sessionID: string }) => Promise<unknown>;
  } | undefined;
  experimental?: {
    session?: {
      background?: (input: { sessionID: string }) => Promise<unknown>;
    } | undefined;
  } | undefined;
}

export interface OpenCodeV2Context extends Omit<PluginContext, "client" | "session" | "tool" | "agent"> {
  location?: { directory?: string; worktree?: string } | undefined;
  directory?: string | undefined;
  worktree?: string | undefined;
  client?: (OpencodeClient & BackgroundCapableClient) | undefined;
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
      model: { id: string; providerID: string; variant?: string | undefined };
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
            input?: unknown;
            execute?: (input: unknown, context?: unknown) => Promise<unknown>;
            [key: string]: unknown;
          }) => void
        ) => void;
        get?: (id: string) => {
          description?: string;
          input?: unknown;
          execute?: (input: unknown, context?: unknown) => Promise<unknown>;
        } | undefined;
      }) => void
    ) => Promise<unknown>;
  } | undefined;
  agent?: {
    transform?: (
      fn: (editor: {
        update: (id: string, fn: (draft: Record<string, unknown>) => void) => void;
      }) => void
    ) => Promise<unknown>;
  } | undefined;
}

export type CategoryModelMap = Partial<Record<BuiltinRoutingCategoryId, string>> & Record<string, string | undefined>;

export interface PluginConfig {
  writeGuardEnabled?: boolean | undefined;
  notepadGuardEnabled?: boolean | undefined;
  outputTruncatorLimit?: number | undefined;
  plannerRestriction?: boolean | undefined;
  intentGateEnabled?: boolean | undefined;
  bashGuardEnabled?: boolean | undefined;
  codeModeGuardEnabled?: boolean | undefined;
  autoBackgroundMs?: number | undefined;
  categoryModels?: CategoryModelMap | undefined;
  openchamberDataDir?: string | undefined;
  escalationGuardEnabled?: boolean | undefined;
  escalationBaseModel?: string | OpenChamberModelRef | undefined;
  escalationStrongerModel?: string | OpenChamberModelRef | undefined;
  decisionStruggleEnabled?: boolean | undefined;
  decisionEndpoint?: string | undefined;
  notepadToolsEnabled?: boolean | undefined;
}

export interface NotepadGuardOptions {
  enabled?: boolean | undefined;
  notepadDirs?: string[] | undefined;
}

export interface CodeModeGuardOptions {
  enabled?: boolean | undefined;
  allowedMethods?: string[] | undefined;
}

export class GuardViolationError extends Error {
  public override name = "GuardViolationError";

  constructor(message: string, public readonly details?: Record<string, unknown>) {
    super(message);
    Object.setPrototypeOf(this, GuardViolationError.prototype);
  }
}

export interface WriteGuardOptions {
  enabled?: boolean | undefined;
  allowedPaths?: string[] | undefined;
  blockedPaths?: string[] | undefined;
}

export interface OutputTruncatorOptions {
  enabled?: boolean | undefined;
  limit?: number | undefined;
}

export interface PlannerRestrictionOptions {
  enabled?: boolean | undefined;
  allowedExtensions?: string[] | undefined;
}

export interface IntentGateOptions {
  enabled?: boolean | undefined;
  keywords?: string[] | undefined;
}

export interface SessionCompactingEvent {
  sessionID: string;
  system?: string | Array<{ type: string; text?: string; [key: string]: unknown }> | undefined;
  [key: string]: unknown;
}
