# OmO 5.x to OpenCode-Discipline: Comprehensive Port Tracking Matrix

This document provides an exhaustive, itemized tracking record of every agent, lifecycle hook, tool, and skill subsystem evaluated during the decomposition of **Oh-My-OpenAgent (OmO 5.x)** into **`opencode-discipline`** for OpenCode v2, OpenChamber, and Gemini 3.x.

---

## 1. Agent Personas (11 Total in OmO)

| Agent | OmO Role & Configuration | Status in `discipline` | Implementation & Architectural Rationale |
| :--- | :--- | :---: | :--- |
| **Sisyphus** | Primary Lead Orchestrator (`claude-opus-5-5 max`) | **Ported Wholesale (1:1)** | `templates/.agents/sisyphus.md`: Main orchestrator. Empirical domain priming; procedural contracts ported 1:1 (Intent Gate, 6-section delegation prompt); narrative fluff pruned. |
| **Prometheus** | Strategic Planner (`claude-fable-5 xhigh`) | **Ported Wholesale (1:1)** | `templates/.agents/prometheus.md`: Primary planner. Constrained by `prometheusGuard` strictly to `.md` plan drafting under `.omo/plans/`. Follows `ulw-plan`. |
| **Atlas** | Master Execution Driver (`claude-sonnet-5`, temp `0.1`) | **Ported Wholesale (1:1)** | `templates/.agents/atlas.md`: Primary boulder-roller. Low-temperature, checklist-obsessed execution driver advancing through plan tasks without speculative redesigns (ADR 0007). |
| **Oracle** | Architecture & Debugging Consultant (`gpt-5.6-sol xhigh`) | **Ported Wholesale (1:1)** | `templates/.agents/oracle.md`: Subagent with `write: deny`, `edit: deny`. High-reasoning consultant for complex architecture, state invariants, and hard bugs. |
| **Explore** | Contextual Codebase Grep (`gpt-6-luna-fast`, temp `0.1`) | **Ported Wholesale (1:1)** | `templates/.agents/explore.md`: Subagent with `write: deny`, `edit: deny`. Fast, read-only reconnaissance mapping local symbols, call sites, and patterns. |
| **Metis** | Pre-Planning Consultant (`claude-fable-5-1`, temp `0.3`) | **Ported Wholesale (1:1)** | `templates/.agents/metis.md`: Subagent with `write: deny`, `edit: deny`. Clean-context probe for unstated assumptions, scope traps, and edge cases before plan drafting (ADR 0005). |
| **Momus** | Adversarial Plan Critic (`gpt-5.6-terra`, temp `0.1`) | **Ported Wholesale (1:1)** | `templates/.agents/momus.md`: Subagent with `write: deny`, `edit: deny`. Clean-context auditor; performs fresh re-read from disk, verifies cited files exist on disk, and emits `APPROVE`/`REVISE` (ADR 0005). |
| **Librarian** | External Reference Grep (`gpt-6-luna-fast`, temp `0.1`) | **Ported Wholesale (1:1)** | `templates/.agents/librarian.md`: Subagent with `write: deny`, `edit: deny`. External doc/OSS research with date awareness (current year), manifest version pinning, sitemap discovery, and GitHub permalinks (ADR 0006). |
| **Sisyphus-Junior** | Ephemeral Category Worker (`claude-sonnet-5`) | **Adjusted / Restructured** | Absorbed into `src/tools/delegate-task.ts`. Spawns child sessions dynamically mapped to category model ladders (`quick`, `deep`, `ultrabrain`, `visual`, `artistry`) (ADR 0002). |
| **Hephaestus** | Autonomous Deep Worker (`gpt-5.6-sol medium`) | **Omitted / Left Behind** | OmO restricted Hephaestus to GPT models. In `discipline`, high-velocity deep implementation is dispatched via `delegate_task(category="deep")` or executed by Sisyphus. |
| **Multimodal-Looker**| Vision & PDF Specialist (`gpt-5.6-sol low`) | **Omitted / Left Behind** | OmO vision wrapper. OpenCode v2 and frontier models (Gemini 3.8) support multimodal image and PDF attachments natively in standard sessions. |

---

## 2. Lifecycle Hooks (62 Total in OmO)

### Tier 1: Session Hooks (24 Hooks)

| Hook | OmO Function | Status in `discipline` | Rationale |
| :--- | :--- | :---: | :--- |
| `writeExistingFileGuard` | Blocks blind writes to existing files | **Ported Wholesale (1:1)** | `src/guards/write-guard.ts`: Enforces prior read before write/edit; canonicalizes paths against `workspaceRoot`. |
| `toolOutputTruncator` | Caps tool outputs at 50KB / 2,000 lines | **Ported Wholesale (1:1)** | `src/guards/output-truncator.ts`: Mutates structured output payloads (`event.result.content[*].text`) in place. |
| `prometheusMdOnly` | Restricts Prometheus agent to markdown | **Ported Wholesale (1:1)** | `src/guards/prometheus-guard.ts`: Intercepts tool calls targeting non-markdown files when `agent === "prometheus"`. |
| `ulwExecute` | Expands `ulw` keyword into execution prompt | **Ported Wholesale (1:1)** | `src/transforms/intent-gate.ts`: Expands `ulw`/`ultrawork` into strict procedural directives. |
| `compactionTodoPreserver` | Restores active todos post-compaction | **Ported Wholesale (1:1)** | `src/transforms/compaction.ts`: Preserves pending todo state across context compaction events. |
| `compactionContextInjector` | Injects critical rules post-compaction | **Ported Wholesale (1:1)** | `src/transforms/compaction.ts`: Injects invariant discipline rules into system context after compaction. |
| `directoryReadmeInjector` | Injects local `README.md` on file read | **Ported Wholesale (1:1)** | `src/guards/directory-readme-injector.ts`: Injects subdirectory documentation into read tool results. |
| `jsonErrorRecovery` | Appends guidance on JSON tool errors | **Ported Wholesale (1:1)** | `src/guards/json-error-recovery.ts`: Breaks hallucinated retry loops by providing immediate syntax instructions. |
| `agentUsageReminder` | Warns on bash `cat`/`head` usage | **Ported (Adjusted)** | Consolidated into `src/guards/tool-usage-guard.ts` to enforce dedicated file tools. |
| `sisyphusJuniorNotepad` | Injects notepad persistence instructions | **Ported (Adjusted)** | `src/tools/delegate-task.ts`: Injects `.omo/notepads/` logging directives into subagent prompts. |
| `taskResumeInfo` | Preserves subagent session IDs | **Ported (Adjusted)** | `src/tools/delegate-task.ts`: Emits continuation session hints on delegated task returns. |
| `goal` | Session goal tracking & account usage | **Adjusted / Restructured** | Streamlined into plan checklists and `boulderContinuation` without separate token accounting. |
| `delegateTaskRetry` | Retries failed subagent dispatches | **Adjusted** | Handled natively inside `delegate_task` execution. |
| `interactiveBashSession` | Tracks persistent tmux panes | **Omitted / Left Behind** | OmO multiplexing hack. OpenChamber provides native integrated PTY terminals. |
| `modelFallback` | Proactive model fallback on rate limits | **Omitted / Left Behind** | Handled natively by OpenCode v2 and provider routers. |
| `runtimeFallback` | Reactive error recovery on session crash | **Omitted / Left Behind** | Handled natively by OpenCode v2 retry states. |
| `thinkMode` | Injects Anthropic thinking blocks | **Omitted / Left Behind** | OpenCode v2 and Gemini 3.x handle reasoning tokens natively. |
| `anthropicContextWindowLimitRecovery`| Recovers from Anthropic 400 errors | **Omitted / Left Behind** | Vendor-specific workaround for Anthropic API edge cases. |
| `autoUpdateChecker` | Notifies on new OmO npm releases | **Omitted / Left Behind** | Dedicated to OmO npm distribution. |
| `astGrepSgProvision` | Auto-installs `sg` CLI binary | **Omitted / Left Behind** | Users install system binaries via package managers. |
| `nonInteractiveEnv` | Sets `CI=1`, `TERM=dumb` | **Omitted / Left Behind** | Handled natively by OpenCode v2 execution environment. |
| `editErrorRecovery` | Recovers from Hashline hash mismatches | **Omitted / Left Behind** | Obsolete; Hashline discarded per ADR 0003. |
| `noSisyphusGpt` | Enforces Claude on Sisyphus | **Omitted / Left Behind** | Arbitrary provider restriction; user chooses models via OpenCode providers. |
| `noHephaestusNonGpt` | Enforces GPT on Hephaestus | **Omitted / Left Behind** | Arbitrary provider restriction. |
| `hephaestusAgentsMdInjector` | Injects `AGENTS.md` for Hephaestus | **Omitted / Left Behind** | OpenCode v2 natively discovers `AGENTS.md`. |
| `legacyPluginToast` | Emits migration warning toasts | **Omitted / Left Behind** | Legacy OmO upgrade artifact. |
| `preemptiveCompaction` | Custom early compaction trigger | **Omitted / Left Behind** | OpenCode v2 manages compaction thresholds natively. |

---

### Tier 2: Tool Guard Hooks (18 Hooks)

| Hook | OmO Function | Status in `discipline` | Rationale |
| :--- | :--- | :---: | :--- |
| `bashFileReadGuard` | Intercepts `cat`/`head` in Bash | **Ported Wholesale (1:1)** | Bundled into `src/guards/tool-usage-guard.ts`. |
| `todoDescriptionOverride` | Injects WHERE/WHY/HOW/RESULT into todo | **Ported Wholesale (1:1)** | Injects strict schema contract into `todowrite` description via `tool.definition`. |
| `commentChecker` | Rejects AI slop comments (`// Ensure valid`)| **Omitted / Left Behind** | Enforced via Oxlint / static analysis rather than runtime interception. |
| `directoryAgentsInjector` | Walks nested `AGENTS.md` up tree | **Omitted / Left Behind** | Handled natively by OpenCode v2 core `ConfigPaths.files`. |
| `emptyTaskResponseDetector` | Detects zero-length subagent outputs | **Omitted / Left Behind** | Handled by OpenCode v2 runner validation. |
| `rulesInjector` | Injects `.omo/rules/*.md` into context | **Omitted / Left Behind** | OpenCode v2 natively auto-loads rules from `.opencode/rules/` and `AGENTS.md`. |
| `tasksTodowriteDisabler` | Disables `todowrite` when tasks active | **Omitted / Left Behind** | OpenCode v2 has unified session task tracking. |
| `readImageResizer` | Clamps image dimensions for 1.x limits | **Omitted / Left Behind** | Modern frontier models accept native image dimensions. |
| `webfetchRedirectGuard` | Blocks circular HTTP redirects | **Omitted / Left Behind** | Built into modern HTTP clients in OpenCode v2. |
| `hashlineReadEnhancer` | Emits `LINE#ID` hashes on read output | **Omitted / Left Behind** | Discarded per ADR 0003 (Gemini 3.8 whitespace penalty). |
| `fsyncSkipWarning` | Suppresses 1.x filesystem sync warnings| **Omitted / Left Behind** | OpenCode 1.x timing defect; resolved in v2. |
| `notepadWriteGuard` | Blocks overwriting `.omo/notepads/` | **Omitted / Left Behind** | Subsumed by notepad append instructions. |
| `planFormatValidator` | Validates YAML plan syntax | **Omitted / Left Behind** | Discarded in favor of structured Markdown plans under ADR 0004. |
| `teamToolGating` | Blocks `team_*` tools in standard turns | **Omitted / Left Behind** | Team Mode omitted per ADR 0008. |

---

### Tier 3: Transform Hooks (7 Hooks)

| Hook | OmO Function | Status in `discipline` | Rationale |
| :--- | :--- | :---: | :--- |
| `keywordDetector` (IntentGate) | Prompts expansion for `ulw` | **Ported Wholesale (1:1)** | `src/transforms/intent-gate.ts`: Intercepts `chat.message` and transforms prompts. |
| `claudeCodeHooks` | Emulates Claude Code `.mcp.json` envs | **Omitted / Left Behind** | OpenCode v2 supports standard `.mcp.json` natively. |
| `contextInjectorMessagesTransform` | Custom message history injector | **Omitted / Left Behind** | OpenCode v2 session projection handles context. |
| `toolPairValidator` | Pairs orphaned tool calls to avoid 400 | **Omitted / Left Behind** | OpenCode 1.x bug workaround; fixed in v2 engine. |
| `teamModeStatusInjector` | Injects team state into prompt | **Omitted / Left Behind** | Team Mode omitted per ADR 0008. |
| `teamMailboxInjector` | Injects unread team messages | **Omitted / Left Behind** | Team Mode omitted per ADR 0008. |
| `monitorStatusInjector` | Injects monitor daemon logs | **Adjusted** | Subsumed by `monitor_list` tool in `src/tools/monitor.ts`. |

---

### Tier 4 & 5: Continuation, Skill, and Event Hooks (13 Hooks)

| Hook | OmO Function | Status in `discipline` | Rationale |
| :--- | :--- | :---: | :--- |
| `todoContinuationEnforcer` (Boulder)| Auto-prompts on idle with pending todos | **Ported Wholesale (1:1)** | `src/continuation/boulder.ts`: Single-flight lock auto-prompting on `session.idle`. |
| `stopContinuationGuard` | Halts continuation loops on `/stop` | **Ported (Adjusted)** | Handled inside `boulder.ts` debounce and session status checks. |
| `atlasHook` | Binds Atlas agent to continuation loop | **Ported Wholesale (1:1)** | Re-established via dedicated `atlas` primary persona and `boulder.ts` (ADR 0007). |
| `categorySkillReminder` | Reminds model to load category skills | **Adjusted** | Subsumed by explicit `skills` parameter in `delegate_task`. |
| `unstableAgentBabysitter` | Kills hanging subagents after 90s | **Omitted / Left Behind** | Handled natively by OpenCode v2 process timers. |
| `backgroundNotificationHook` | Emits OS desktop notifications | **Omitted / Left Behind** | OpenChamber GUI provides native notification toast center. |
| `autoSlashCommand` | Auto-expands slash commands | **Omitted / Left Behind** | OpenCode v2 natively parses slash commands. |
| `team-idle-wake-hint` | Wakes team members on lead message | **Omitted / Left Behind** | Team Mode omitted per ADR 0008. |
| `team-lead-orphan-handler` | Cleans up orphaned team members | **Omitted / Left Behind** | Team Mode omitted per ADR 0008. |
| `team-member-error-handler` | Routes subagent crashes to team lead | **Omitted / Left Behind** | Team Mode omitted per ADR 0008. |
| `team-member-status-handler`| Syncs task status across team mailboxes| **Omitted / Left Behind** | Team Mode omitted per ADR 0008. |

---

## 3. Tool Inventory (38 Total in OmO)

| Tool | Category | Status in `discipline` | Implementation & Rationale |
| :--- | :--- | :---: | :--- |
| `write` | Core File | **Natively in OpenCode v2** | Guarded by `writeExistingFileGuard` and `prometheusGuard`. |
| `edit` (standard) | Core File | **Natively in OpenCode v2** | Standard whitespace-tolerant replace; guarded by `writeExistingFileGuard` and `prometheusGuard`. |
| `read` | Core File | **Natively in OpenCode v2** | Tracks read set for `writeExistingFileGuard`; augmented by `directoryReadmeInjector` and `outputTruncator`. |
| `grep`, `glob` | Core Search | **Natively in OpenCode v2** | Built-in search tools in OpenCode v2. |
| `session_list`, `session_read`, `session_search`, `session_info` | Core Session | **Natively in OpenCode v2** | Built-in HTTP and CLI session commands in OpenCode v2. |
| `background_output`, `background_cancel` | Core Subagents | **Natively in OpenCode v2** | Built-in background task lifecycle in OpenCode v2. |
| `call_omo_agent`, `task` | Core Delegation | **Ported & Unified** | Unified into `src/tools/delegate-task.ts`, supporting both `category` and `subagent_type` (ADR 0002). |
| `monitor_start`, `monitor_stop`, `monitor_list`, `monitor_output` (4 tools) | Daemon Management | **Ported Wholesale (1:1)** | `src/tools/monitor.ts`: Spawns, monitors, and streams background processes with zero external dependencies. |
| `edit` (Hashline `LINE#ID`) | Gated Editor | **Omitted / Left Behind** | Discarded per ADR 0003 (Gemini 3.8 whitespace penalty & token bloat). |
| `interactive_bash` | Terminal Multiplexing | **Omitted / Left Behind** | Tmux-only tool; OpenChamber provides native integrated PTY terminals. |
| `create_goal`, `update_goal`, `get_goal` (3 tools) | Goal Tracking | **Adjusted / Streamlined** | Replaced by `todowrite` and `boulderContinuation`. |
| `task_create`, `task_get`, `task_list`, `task_update` (4 tools) | Task Tracking | **Adjusted / Streamlined** | Replaced by `todowrite`. |
| `team_*` (12 tools) | Parallel Teams | **Omitted / Left Behind** | Discarded per ADR 0008; OpenChamber Git worktrees replace CLI team orchestration. |
| `look_at` | Media Extraction | **Omitted / Left Behind** | OpenCode v2 and frontier models support multimodal attachments natively. |
| `skill`, `skill_mcp` | Skill Proxy | **Adjusted / Omitted** | Dynamic skill text injection handled inside `delegate_task`; CodeMode supported natively in v2. |
| Built-in LSP MCP (8 tools) | Code Intelligence | **Natively in OpenCode v2** | OpenCode v2 ships native LSP integration. |

---

## 4. Skills & Planning Frameworks

| Skill / Subsystem | OmO Location | Status in `discipline` | Implementation & Rationale |
| :--- | :--- | :---: | :--- |
| `ulw-plan` | `packages/shared-skills/skills/ulw-plan/` | **Ported Wholesale (1:1)** | `templates/skills/ulw-plan/`: Restored progressive disclosure (`intent-clear.md`, `intent-unclear.md`, `full-workflow.md`), user gap ledger, adversarial lanes, and `scripts/scaffold-plan.mjs` (ADR 0004). |
| `test-discipline` rule | `.omo/rules/test-discipline.md` | **Ported Wholesale (1:1)** | `templates/.omo/rules/test-discipline.md`: Enforces behavior-driven testing, zero mocks for business logic, and given/when/then structure. |
| `boundary-discipline` rule | `.omo/rules/boundary-discipline.md` | **Ported Wholesale (1:1)** | `templates/.omo/rules/boundary-discipline.md`: Concentrates validation and error handling strictly at system boundaries. |
| Skill-Embedded Tier-3 MCPs | `SkillMcpManager` (OAuth 2.0 PKCE) | **Omitted / Left Behind** | OpenCode v2 provides native CodeMode and `.mcp.json` servers without requiring a custom in-plugin proxy daemon. |

---

## 5. Summary Scorecard

- **Agents**: **8 Ported** (`sisyphus`, `prometheus`, `atlas`, `oracle`, `explore`, `metis`, `momus`, `librarian`), **1 Restructured** (`sisyphus-junior` $\rightarrow$ `delegate_task`), **2 Omitted** (`hephaestus` vendor lock, `multimodal-looker` native).
- **Core Cognitive Discipline Hooks**: **100% Ported** (Write-before-read, output truncation, Prometheus `.md` guard, IntentGate, Boulder auto-continuation, compaction todo preservation, directory readme injection, JSON error recovery, tool usage guard).
- **OpenCode 1.x Scaffolding & Terminal Hacks**: **100% Discarded** (Tmux Team Mode, Hashline, `Array.prototype.sort` monkey-patching, 1.x tool-pair crash recovery, TUI clipping guards).
