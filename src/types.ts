export type AgentCategory = "quick" | "deep" | "ultrabrain" | "visual" | "unspecified-low" | "unspecified-high" | "artistry";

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
  category?: AgentCategory | string;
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
  [key: string]: any;
}

export interface BoulderContinuationOptions {
  enabled?: boolean;
  stateDir?: string;
}
