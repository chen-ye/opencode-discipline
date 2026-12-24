import {
  GuardViolationError,
  type OpenChamberModelRef,
  type OpenCodeV2ToolDefinition,
} from "../types.js";
import { formatModelRef } from "../tools/delegate-task.js";
import { transformToolResultText } from "../utils/tool-result-text.js";

export interface EscalationGuardOptions {
  enabled?: boolean | undefined;
  failureThreshold?: number | undefined;
  decisionStruggleEnabled?: boolean | undefined;
  decisionEndpoint?: string | undefined;
  decisionThreshold?: number | undefined;
  decisionMinSteps?: number | undefined;
  decisionTimeoutMs?: number | undefined;
  targetAgents?: ReadonlySet<string> | undefined;
  baseModel?: OpenChamberModelRef | undefined;
  strongerModel?: OpenChamberModelRef | undefined;
  switchModel?: ((input: { sessionID: string; model: OpenChamberModelRef }) => Promise<unknown>) | undefined;
  getSessionModel?: ((sessionID: string) => Promise<OpenChamberModelRef | undefined>) | undefined;
  isSquadWorker?: ((sessionID: string) => Promise<boolean> | boolean) | undefined;
  fetchFn?: typeof fetch | undefined;
}

interface TraceEntry {
  tool: string;
  target: string;
  failed: boolean;
  snippet: string;
}

interface EscalationSessionState {
  phase: "executing" | "escalated";
  consecutiveFailures: number;
  stepsSinceDecisionCheck: number;
  blockUntilEscalated: boolean;
  pendingReason?: string | undefined;
  baseModel?: OpenChamberModelRef | undefined;
  recentTrace: TraceEntry[];
}

const DEFAULT_BASE_MODEL: OpenChamberModelRef = {
  providerID: "google",
  modelID: "gemini-helium",
  variant: "high",
};

const DEFAULT_STRONGER_MODEL: OpenChamberModelRef = {
  providerID: "google",
  modelID: "gemini-4-carbon",
  variant: "high",
};

const DEFAULT_DECISION_ENDPOINT = "http://127.0.0.1:4006/v1beta/decisions";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const DEFAULT_TARGET_AGENTS = new Set(["executor"]);
const READ_ONLY_TOOLS = new Set([
  "read",
  "glob",
  "grep",
  "safe_grep",
  "safe_glob",
  "webfetch",
  "websearch",
  "escalate_to_stronger",
  "return_to_executor",
  "openchamber_knowledge",
  "openchamber_memory",
  "question",
  "skill",
]);
const READ_ONLY_OPENCHAMBER_ACTIONS = new Set([
  "squad.status",
  "squad.result",
  "squad.messages",
  "session.list",
  "session.status",
  "session.messages",
  "projects.list",
  "models.list",
  "models.search",
  "machines.list",
  "wait.list",
  "watch.list",
  "watch.read",
  "folder.list",
]);
const TRACKED_ACTION_TOOLS = new Set(["shell", "bash", "write", "edit", "execute", "subagent"]);
const MUTATING_BLOCKED_TOOLS = new Set(["shell", "bash", "write", "edit", "execute"]);
const SQUAD_NUDGE_MARKER = "[ESCALATION NUDGE]";
const MAX_TRACE_ENTRIES = 8;
const MAX_CONSECUTIVE_PROBE_FAILURES = 2;

function isReadOnlyToolCall(toolLower: string, args?: Record<string, unknown>): boolean {
  if (READ_ONLY_TOOLS.has(toolLower)) return true;
  if (toolLower !== "openchamber") return false;
  const action = typeof args?.action === "string" ? args.action.trim().toLowerCase() : "";
  if (!action) return false;
  if (READ_ONLY_OPENCHAMBER_ACTIONS.has(action)) return true;
  if (action === "squad.knowledge") {
    const params =
      args?.parameters && typeof args.parameters === "object"
        ? (args.parameters as Record<string, unknown>)
        : args;
    const squadObj =
      params?.squad && typeof params.squad === "object"
        ? (params.squad as Record<string, unknown>)
        : undefined;
    return !Array.isArray(squadObj?.knowledge) || squadObj.knowledge.length === 0;
  }
  return false;
}

function sameModelRef(a: OpenChamberModelRef, b: OpenChamberModelRef): boolean {
  return (
    a.providerID === b.providerID &&
    a.modelID === b.modelID &&
    (a.variant ?? undefined) === (b.variant ?? undefined)
  );
}

export function validateDecisionEndpoint(rawEndpoint: string): string | null {
  try {
    const parsed = new URL(rawEndpoint);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const allowRemote = process.env.OPENCODE_DISCIPLINE_ALLOW_REMOTE_DECISION_ENDPOINT === "1";
    const host = parsed.hostname.toLowerCase();
    if (!allowRemote && !LOOPBACK_HOSTS.has(host)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractErrorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const rec = error as Record<string, unknown>;
    if (typeof rec.message === "string") return rec.message;
  }
  return "";
}

function extractResultText(result: unknown, error?: unknown): string {
  if (typeof result === "string") return result;
  if (result && typeof result === "object") {
    const rec = result as Record<string, unknown>;
    if (typeof rec.content === "string") return rec.content;
    if (Array.isArray(rec.content)) {
      const joined = rec.content
        .map((part) =>
          part && typeof part === "object" && typeof (part as Record<string, unknown>).text === "string"
            ? (part as Record<string, unknown>).text
            : ""
        )
        .filter(Boolean)
        .join("\n");
      if (joined) return joined;
    }
    if (rec.output && typeof rec.output === "object") {
      const outRec = rec.output as Record<string, unknown>;
      if (typeof outRec.content === "string") return outRec.content;
      if (typeof outRec.output === "string") return outRec.output;
    }
  }
  return extractErrorMessage(error);
}

function extractStructuredExitCode(rec: Record<string, unknown>): number | undefined {
  if (typeof rec.exitCode === "number") return rec.exitCode;
  if (rec.output && typeof rec.output === "object") {
    const outRec = rec.output as Record<string, unknown>;
    if (typeof outRec.exit === "number") return outRec.exit;
    if (typeof outRec.exitCode === "number") return outRec.exitCode;
  }
  if (rec.metadata && typeof rec.metadata === "object") {
    const meta = rec.metadata as Record<string, unknown>;
    if (typeof meta.exit === "number") return meta.exit;
    if (typeof meta.exitCode === "number") return meta.exitCode;
  }
  return undefined;
}

function isToolFailure(
  toolLower: string,
  status: string | undefined,
  result: unknown,
  error?: unknown
): boolean {
  if (status === "error" || error !== undefined) return true;
  if (result && typeof result === "object") {
    const rec = result as Record<string, unknown>;
    if (rec.isError === true || rec.ok === false) return true;
    const exitCode = extractStructuredExitCode(rec);
    if (exitCode !== undefined) {
      return exitCode !== 0;
    }
  }

  const text = extractResultText(result, error).trim();
  if (!text) return false;
  if (/^(?:GuardViolationError|Safety Violation:|Error:)/i.test(text)) return true;
  if (toolLower === "shell" || toolLower === "bash") {
    if (/(?:^|\n)(?:Exit code|Command failed with exit code):\s*[1-9]\d*/i.test(text)) return true;
  }
  return false;
}

function summarizeTarget(args: Record<string, unknown>): string {
  for (const key of ["path", "filePath", "command", "description", "pattern"]) {
    const val = args[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim().slice(0, 100);
    }
  }
  return "";
}

function isTestEnvironment(): boolean {
  return process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test" || Boolean(process.env.OPENCODE_TEST_HOME);
}

export function createEscalationGuard(options?: EscalationGuardOptions) {
  const enabled = options?.enabled ?? true;
  const failureThreshold = Math.max(1, options?.failureThreshold ?? 2);
  const validatedEndpoint = validateDecisionEndpoint(options?.decisionEndpoint ?? DEFAULT_DECISION_ENDPOINT);
  const decisionStruggleEnabled =
    Boolean(validatedEndpoint) && (options?.decisionStruggleEnabled ?? !isTestEnvironment());
  const decisionThreshold = options?.decisionThreshold ?? 0.78;
  const decisionMinSteps = Math.max(1, options?.decisionMinSteps ?? 3);
  const decisionTimeoutMs = Math.max(100, options?.decisionTimeoutMs ?? 1500);
  const targetAgents = options?.targetAgents ?? DEFAULT_TARGET_AGENTS;
  const defaultBaseModel = options?.baseModel ?? DEFAULT_BASE_MODEL;
  const strongerModel = options?.strongerModel ?? DEFAULT_STRONGER_MODEL;
  const fetchFn = options?.fetchFn ?? globalThis.fetch;

  const sessions = new Map<string, EscalationSessionState>();
  const squadWorkerCache = new Map<string, boolean>();
  const squadWorkerInFlight = new Map<string, Promise<boolean>>();
  let consecutiveProbeFailures = 0;
  let probeCircuitOpen = false;

  function startSquadWorkerCheck(sessionID: string): boolean | Promise<boolean> {
    const fn = options?.isSquadWorker;
    if (!fn) return false;
    const cached = squadWorkerCache.get(sessionID);
    if (cached !== undefined) return cached;
    const existing = squadWorkerInFlight.get(sessionID);
    if (existing) return existing;

    try {
      const value = fn(sessionID);
      if (typeof value === "boolean") {
        squadWorkerCache.set(sessionID, value);
        return value;
      }
      const pending = Promise.resolve(value)
        .then((resolved) => {
          const result = Boolean(resolved);
          squadWorkerCache.set(sessionID, result);
          return result;
        })
        .catch(() => false)
        .finally(() => {
          squadWorkerInFlight.delete(sessionID);
        });
      squadWorkerInFlight.set(sessionID, pending);
      return pending;
    } catch {
      // Do not cache transient lookup failures; treat as non-Squad for this call.
      return false;
    }
  }

  function resolveSquadWorker(sessionID: string): Promise<boolean> {
    return Promise.resolve(startSquadWorkerCheck(sessionID));
  }

  function peekOrStartSquadWorker(sessionID: string): boolean | undefined {
    const check = startSquadWorkerCheck(sessionID);
    return typeof check === "boolean" ? check : undefined;
  }

  function getOrCreateState(sessionID: string): EscalationSessionState {
    let state = sessions.get(sessionID);
    if (!state) {
      state = {
        phase: "executing",
        consecutiveFailures: 0,
        stepsSinceDecisionCheck: 0,
        blockUntilEscalated: false,
        recentTrace: [],
      };
      sessions.set(sessionID, state);
    }
    return state;
  }

  function isTargetAgent(agent: string | undefined): boolean {
    if (typeof agent !== "string") return false;
    const normalized = agent.trim().toLowerCase();
    return normalized.length > 0 && targetAgents.has(normalized);
  }

  async function captureBaseModel(sessionID: string, state: EscalationSessionState): Promise<void> {
    if (state.phase !== "executing" || state.baseModel || !options?.getSessionModel) return;
    try {
      const current = await options.getSessionModel(sessionID);
      if (current && !sameModelRef(current, strongerModel)) {
        state.baseModel = current;
      }
    } catch {}
  }

  async function switchToModel(sessionID: string, model: OpenChamberModelRef): Promise<boolean> {
    if (!options?.switchModel) return false;
    try {
      await options.switchModel({ sessionID, model });
      return true;
    } catch {
      return false;
    }
  }

  async function evaluateStruggleWithDecision2(state: EscalationSessionState): Promise<boolean> {
    if (
      !decisionStruggleEnabled ||
      !validatedEndpoint ||
      probeCircuitOpen ||
      typeof fetchFn !== "function" ||
      state.recentTrace.length === 0
    ) {
      return false;
    }
    const traceText = state.recentTrace
      .map((entry, idx) => `${idx + 1}. ${entry.tool}(${entry.target || "-"}) -> ${entry.failed ? "FAIL" : "OK"}: ${entry.snippet}`)
      .join("\n");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), decisionTimeoutMs);
    try {
      const response = await fetchFn(validatedEndpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: "gemini-decision-2",
          input: `Recent executor tool trace:\n${traceText}`,
          questions: {
            struggling: {
              type: "noul",
              instructions: "Evaluate whether the coding executor is struggling or thrashing and needs escalation to a stronger reasoning model.",
              criteria: {
                true_description: "The executor is thrashing with repeated edits to the same file, looping on recurring errors, or hitting unknown unknowns without clear forward progress.",
                false_description: "The executor is making steady forward progress along the plan.",
              },
            },
          },
        }),
      });
      if (!response.ok) {
        consecutiveProbeFailures += 1;
        if (consecutiveProbeFailures >= MAX_CONSECUTIVE_PROBE_FAILURES) {
          probeCircuitOpen = true;
        }
        return false;
      }
      consecutiveProbeFailures = 0;
      const body = (await response.json()) as { answers?: { struggling?: { noul?: number } } };
      const score = body?.answers?.struggling?.noul;
      return typeof score === "number" && Number.isFinite(score) && score >= decisionThreshold;
    } catch {
      consecutiveProbeFailures += 1;
      if (consecutiveProbeFailures >= MAX_CONSECUTIVE_PROBE_FAILURES) {
        probeCircuitOpen = true;
      }
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  function formatEscalationBanner(reason: string, switched: boolean): string {
    const targetRef = formatModelRef(strongerModel);
    return switched
      ? `\n\n[ESCALATED TO ${targetRef}] Reason: ${reason}. You are now running on ${targetRef} in the same conversation. Diagnose the root cause, resolve any plan/design ambiguity, and call \`return_to_executor\` once ready to hand execution back.`
      : `\n\n[ESCALATION REQUIRED -> ${targetRef}] Reason: ${reason}. Stop retrying the same approach and call \`escalate_to_stronger\` (or consult \`architect\`) to diagnose the issue.`;
  }

  function applyBannerToContext(
    context: { result?: unknown; error?: unknown },
    reason: string,
    switched: boolean
  ): void {
    const banner = formatEscalationBanner(reason, switched);
    if (context.result !== undefined) {
      context.result = transformToolResultText(context.result, (text) => `${text}${banner}`).result;
    }
    if (context.error && typeof context.error === "object") {
      const errRec = context.error as { message?: unknown };
      if (typeof errRec.message === "string" && !errRec.message.includes(banner.trim())) {
        errRec.message = `${errRec.message}${banner}`;
      }
    }
  }

  function formatSquadNudgeBanner(reason: string): string {
    return `\n\n${SQUAD_NUDGE_MARKER} Reason: ${reason}. Stop thrashing on the same approach and report back via \`openchamber_report({ state: "needs-decision", summary: "...", question: "..." })\` (or \`state: "failed", summary: "..."\` if blocked/unrecoverable).`;
  }

  function applySquadNudgeToContext(
    context: { result?: unknown; error?: unknown },
    reason: string
  ): void {
    const banner = formatSquadNudgeBanner(reason);
    if (context.result !== undefined) {
      context.result = transformToolResultText(context.result, (text) =>
        text.includes(SQUAD_NUDGE_MARKER) ? text : `${text}${banner}`
      ).result;
    }
    if (context.error && typeof context.error === "object") {
      const errRec = context.error as { message?: unknown };
      if (typeof errRec.message === "string" && !errRec.message.includes(SQUAD_NUDGE_MARKER)) {
        errRec.message = `${errRec.message}${banner}`;
      }
    }
  }

  function nudgeSquadWorker(
    state: EscalationSessionState,
    reason: string,
    context: { result?: unknown; error?: unknown }
  ): void {
    state.pendingReason = reason;
    // Reset counters after nudging so we do not spam subsequent non-triggering steps;
    // a new nudge requires another failure streak or full decisionMinSteps window.
    state.consecutiveFailures = 0;
    state.stepsSinceDecisionCheck = 0;
    state.blockUntilEscalated = false;
    applySquadNudgeToContext(context, reason);
  }

  async function transitionToEscalated(
    sessionID: string,
    state: EscalationSessionState,
    reason: string,
    context?: { result?: unknown; error?: unknown }
  ): Promise<boolean> {
    await captureBaseModel(sessionID, state);
    const switched = await switchToModel(sessionID, strongerModel);
    state.pendingReason = reason;
    state.consecutiveFailures = 0;
    state.stepsSinceDecisionCheck = 0;
    if (switched) {
      state.phase = "escalated";
      state.blockUntilEscalated = false;
    } else if (context) {
      state.blockUntilEscalated = true;
    } else {
      state.phase = "escalated";
      state.blockUntilEscalated = false;
    }
    if (context) {
      applyBannerToContext(context, reason, switched);
    }
    return switched;
  }

  function buildEscalateTool(): OpenCodeV2ToolDefinition {
    return {
      name: "escalate_to_stronger",
      description:
        "Upgrade the active session in-place to the stronger reasoning model (e.g. google/gemini-4-carbon#high) when hitting unknown unknowns, broken plan assumptions, unmade architectural choices, or repeated failures.",
      options: { codemode: false },
      input: {
        type: "object",
        properties: {
          reason: { type: "string", description: "Concrete issue, ambiguity, or failure requiring the stronger model." },
          suspected_cause: { type: "string", description: "Optional hypothesis or observations so far." },
          failing_step: { type: "string", description: "Optional plan step or check that is blocked." },
        },
        required: ["reason"],
      },
      async execute(rawInput, rawContext) {
        const input = (rawInput && typeof rawInput === "object" ? rawInput : {}) as Record<string, unknown>;
        const ctx = (rawContext && typeof rawContext === "object" ? rawContext : {}) as {
          sessionID?: string;
          agent?: string;
        };
        if (!enabled) {
          return { content: "Error: Escalation guard is disabled for this session." };
        }
        if (ctx.agent !== undefined && !isTargetAgent(String(ctx.agent))) {
          return { content: `Error: escalate_to_stronger is restricted to ${[...targetAgents].join(", ")} sessions.` };
        }
        const sessionID = typeof ctx.sessionID === "string" && ctx.sessionID.trim() ? ctx.sessionID.trim() : "default";
        if (await resolveSquadWorker(sessionID)) {
          return {
            content:
              'Error: escalate_to_stronger is disabled for Squad worker sessions. Use `openchamber_report({ state: "needs-decision", summary: "...", question: "..." })` (or `state: "failed", summary: "..."` if blocked/unrecoverable) instead.',
          };
        }
        const reason = typeof input.reason === "string" && input.reason.trim() ? input.reason.trim() : "Executor requested stronger model assistance";

        const state = getOrCreateState(sessionID);
        const switched = await transitionToEscalated(sessionID, state, reason);

        const targetRef = formatModelRef(strongerModel);
        const extras = [
          typeof input.failing_step === "string" && input.failing_step.trim() ? `Step: ${input.failing_step.trim()}` : "",
          typeof input.suspected_cause === "string" && input.suspected_cause.trim() ? `Observed: ${input.suspected_cause.trim()}` : "",
        ]
          .filter(Boolean)
          .join("\n");

        return {
          content: [
            switched
              ? `[ESCALATED TO ${targetRef}] Session model switched for the next turn.`
              : `[ESCALATION RECORDED -> ${targetRef}] (session.switchModel unavailable; proceed carefully or consult architect).`,
            `Reason: ${reason}`,
            extras,
            "Next: Diagnose the root cause, resolve any ambiguity without blind edits, and call `return_to_executor({ guidance })` when ready to resume execution.",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      },
    };
  }

  function buildReturnTool(): OpenCodeV2ToolDefinition {
    return {
      name: "return_to_executor",
      description:
        "Hand execution back down to the fast execution model (e.g. google/gemini-helium#high) after diagnosing an issue or repairing the plan.",
      options: { codemode: false },
      input: {
        type: "object",
        properties: {
          guidance: { type: "string", description: "Concrete diagnosis, fix strategy, or constraint for the executor." },
          updated_plan: { type: "string", description: "Optional revised steps to follow." },
        },
        required: ["guidance"],
      },
      async execute(rawInput, rawContext) {
        const input = (rawInput && typeof rawInput === "object" ? rawInput : {}) as Record<string, unknown>;
        const ctx = (rawContext && typeof rawContext === "object" ? rawContext : {}) as {
          sessionID?: string;
          agent?: string;
        };
        if (!enabled) {
          return { content: "Error: Escalation guard is disabled for this session." };
        }
        if (ctx.agent !== undefined && !isTargetAgent(String(ctx.agent))) {
          return { content: `Error: return_to_executor is restricted to ${[...targetAgents].join(", ")} sessions.` };
        }
        const sessionID = typeof ctx.sessionID === "string" && ctx.sessionID.trim() ? ctx.sessionID.trim() : "default";
        if (await resolveSquadWorker(sessionID)) {
          return {
            content:
              'Error: return_to_executor is disabled for Squad worker sessions. Use `openchamber_report({ state: "needs-decision", summary: "...", question: "..." })` (or `state: "failed", summary: "..."` if blocked/unrecoverable) instead.',
          };
        }
        const guidance = typeof input.guidance === "string" && input.guidance.trim() ? input.guidance.trim() : "Proceed with repaired approach.";

        const state = getOrCreateState(sessionID);
        const returnTarget = state.baseModel ?? defaultBaseModel;
        const switched = await switchToModel(sessionID, returnTarget);
        state.phase = "executing";
        state.consecutiveFailures = 0;
        state.stepsSinceDecisionCheck = 0;
        state.blockUntilEscalated = false;
        state.pendingReason = undefined;

        const targetRef = formatModelRef(returnTarget);
        const planNote =
          typeof input.updated_plan === "string" && input.updated_plan.trim()
            ? `\nUpdated plan:\n${input.updated_plan.trim()}`
            : "";

        return {
          content: `${switched ? `[RETURNED TO ${targetRef}]` : `[HANDOFF RECORDED -> ${targetRef}]`} Guidance: ${guidance}${planNote}`,
        };
      },
    };
  }

  return {
    tools: [buildEscalateTool(), buildReturnTool()],

    resolveSquadWorker,

    getSessionState(sessionID: string): Readonly<EscalationSessionState> | undefined {
      return sessions.get(sessionID);
    },

    getHiddenToolNames(params: {
      agent?: string | undefined;
      sessionID?: string | undefined;
      isSquadWorker?: boolean | undefined;
    }): Set<string> {
      if (!enabled || !isTargetAgent(params.agent)) {
        return new Set(["escalate_to_stronger", "return_to_executor"]);
      }
      if (params.isSquadWorker !== undefined) {
        if (params.isSquadWorker) {
          return new Set(["escalate_to_stronger", "return_to_executor"]);
        }
      } else if (params.sessionID && options?.isSquadWorker) {
        // Fail closed while an async lookup is pending so Squad workers never see these tools.
        if (peekOrStartSquadWorker(params.sessionID) !== false) {
          return new Set(["escalate_to_stronger", "return_to_executor"]);
        }
      }
      const state = params.sessionID ? sessions.get(params.sessionID) : undefined;
      return state?.phase === "escalated"
        ? new Set(["escalate_to_stronger"])
        : new Set(["return_to_executor"]);
    },

    beforeToolExecute(context: {
      tool: string;
      sessionID?: string | undefined;
      agent?: string | undefined;
      args?: Record<string, unknown> | undefined;
    }) {
      if (!enabled || !isTargetAgent(context.agent) || !context.sessionID) return;
      if (squadWorkerCache.get(context.sessionID) === true) return;
      const state = sessions.get(context.sessionID);
      if (!state || !state.blockUntilEscalated) return;

      const toolLower = context.tool.toLowerCase();
      if (toolLower === "escalate_to_stronger" || toolLower === "return_to_executor") {
        return;
      }
      if (toolLower === "subagent") {
        const targetAgent =
          typeof context.args?.agent === "string" ? context.args.agent.trim().toLowerCase() : "";
        if (targetAgent === "architect") {
          state.blockUntilEscalated = false;
        }
        return;
      }
      if (MUTATING_BLOCKED_TOOLS.has(toolLower)) {
        throw new GuardViolationError(
          `[Escalation Gate] Execution blocked pending diagnosis (${state.pendingReason ?? "repeated execution issue"}). Call \`escalate_to_stronger\` (or consult \`architect\` via \`subagent\`) before retrying mutating/shell actions.`,
          { sessionID: context.sessionID, consecutiveFailures: state.consecutiveFailures }
        );
      }
    },

    async afterToolExecute(context: {
      tool: string;
      sessionID?: string | undefined;
      status?: string | undefined;
      agent?: string | undefined;
      args?: Record<string, unknown> | undefined;
      error?: unknown;
      result?: unknown;
    }) {
      if (!enabled || !context.sessionID) return;
      const toolLower = context.tool.toLowerCase();
      if (isReadOnlyToolCall(toolLower, context.args)) return;

      const squadWorker = await resolveSquadWorker(context.sessionID);
      if (!squadWorker && !isTargetAgent(context.agent)) return;

      const state = getOrCreateState(context.sessionID);
      if (!squadWorker && state.phase === "escalated") return;

      const failed = isToolFailure(toolLower, context.status, context.result, context.error);
      if (failed) {
        state.consecutiveFailures += 1;
      } else if (TRACKED_ACTION_TOOLS.has(toolLower)) {
        state.consecutiveFailures = 0;
      }

      const rawText = extractResultText(context.result, context.error).replace(/\s+/g, " ").trim();
      state.recentTrace.push({
        tool: toolLower,
        target: summarizeTarget(context.args ?? {}),
        failed,
        snippet: rawText.slice(0, 200),
      });
      if (state.recentTrace.length > MAX_TRACE_ENTRIES) {
        state.recentTrace.shift();
      }
      state.stepsSinceDecisionCheck += 1;

      if (failed && state.consecutiveFailures >= failureThreshold) {
        const reason = `${state.consecutiveFailures} consecutive execution/verification failures`;
        if (squadWorker) {
          nudgeSquadWorker(state, reason, context);
        } else {
          await transitionToEscalated(context.sessionID, state, reason, context);
        }
        return;
      }

      if (decisionStruggleEnabled && state.stepsSinceDecisionCheck >= decisionMinSteps) {
        state.stepsSinceDecisionCheck = 0;
        const struggling = await evaluateStruggleWithDecision2(state);
        if (struggling) {
          const reason = "Decision-2 detected execution thrashing or unknown unknowns";
          if (squadWorker) {
            nudgeSquadWorker(state, reason, context);
          } else {
            await transitionToEscalated(context.sessionID, state, reason, context);
          }
        }
      }
    },
  };
}
