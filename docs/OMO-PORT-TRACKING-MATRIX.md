# OmO 5.x to OpenCode-Discipline: Comprehensive Port Tracking Matrix

This document provides an audited, code-verified record of every agent, lifecycle hook, guard, tool, and skill subsystem in **`opencode-discipline`** compared against **Oh-My-OpenAgent (OmO 5.x)**, **OpenCode v2**, and **OpenChamber**.

---

## 1. Agent Personas (11 Total in OmO)

| Agent | OmO Role & Configuration | Status in `discipline` | Implementation & Architectural Rationale |
| :--- | :--- | :---: | :--- |
| **Sisyphus** | Primary Lead Orchestrator (`claude-opus-5-5 max`) | **Ported Wholesale (1:1)** | `templates/.agents/sisyphus.md`: Main orchestrator. Empirical domain priming; procedural contracts ported 1:1 (Intent Gate, 6-section delegation prompt, native `subagent` vs `openchamber_workflow` routing); narrative fluff pruned. |
| **Prometheus** | Strategic Planner (`claude-fable-5 xhigh`) | **Ported & Unified with OpenChamber** | `templates/.agents/prometheus.md`: Primary planner. Constrained by `prometheusGuard` strictly to `.md` plan drafting via `openchamber_knowledge` (`## Steps`) or `.openchamber/plans/`. Follows `ulw-plan`. |
| **Atlas** | Master Execution Driver (`claude-sonnet-5`, temp `0.1`) | **Ported & Unified with OpenChamber** | `templates/.agents/atlas.md`: Primary checklist driver. Low-temperature execution driver advancing through `openchamber_knowledge` plan `## Steps` and `ready: true` DAG todos without speculative redesigns, compatible with OpenChamber Goal Mode. |
| **Oracle** | Architecture & Debugging Consultant (`gpt-5.6-sol xhigh`) | **Ported Wholesale (1:1)** | `templates/.agents/oracle.md`: Subagent with `write: deny`, `edit: deny`. High-reasoning consultant for complex architecture, state invariants, and hard bugs (routed to `hard` category by default). |
| **Explore** | Contextual Codebase Grep (`gpt-6-luna-fast`, temp `0.1`) | **Ported Wholesale (1:1)** | `templates/.agents/explore.md`: Subagent with `write: deny`, `edit: deny`. Fast, read-only reconnaissance mapping local symbols, call sites, and patterns (routed to `research` category by default). |
| **Metis** | Pre-Planning Consultant (`claude-fable-5-1`, temp `0.3`) | **Ported Wholesale (1:1)** | `templates/.agents/metis.md`: Subagent with `write: deny`, `edit: deny`. Clean-context probe for unstated assumptions, scope traps, and edge cases before plan drafting (ADR 0005). |
| **Momus** | Adversarial Plan Critic (`gpt-5.6-terra`, temp `0.1`) | **Ported Wholesale (1:1)** | `templates/.agents/momus.md`: Subagent with `write: deny`, `edit: deny`. Clean-context auditor; performs fresh re-read from disk, verifies `## Steps` and cited files exist on disk, and emits `APPROVE`/`REVISE` (ADR 0005). |
| **Librarian** | External Reference Grep (`gpt-6-luna-fast`, temp `0.1`) | **Ported Wholesale (1:1)** | `templates/.agents/librarian.md`: Subagent with `write: deny`, `edit: deny`. External doc/OSS research with date awareness, manifest version pinning, sitemap discovery, and GitHub permalinks (ADR 0006). |
| **Sisyphus-Junior** | Ephemeral Category Worker (`claude-sonnet-5`) | **Unified into Native `subagent`** | Absorbed into `src/tools/delegate-task.ts` and `src/index.ts`. Augments OpenCode v2's native `subagent` tool with OpenChamber `<dataDir>/routing.json` categories (`trivial`, `research`, `implement`, `hard` + user custom categories), `<Category_Context>`, `SKILL.md` injection, and `[SUBAGENT NOTEPAD DIRECTIVE]` (ADR 0002). |
| **Hephaestus** | Autonomous Deep Worker (`gpt-5.6-sol medium`) | **Omitted / Left Behind** | OmO restricted Hephaestus to GPT models. In `discipline`, high-velocity implementation is dispatched via `subagent(category="implement")` or executed by Sisyphus. |
| **Multimodal-Looker**| Vision & PDF Specialist (`gpt-5.6-sol low`) | **Omitted / Left Behind** | OmO vision wrapper. OpenCode v2 and frontier models support multimodal image and PDF attachments natively in standard sessions. |

---

## 2. Lifecycle Hooks & Runtime Guards (Pure OpenCode v2)

### Tier 1: Session & Context Hooks

| Hook | OmO Function | Status in `discipline` | Implementation & Rationale |
| :--- | :--- | :---: | :--- |
| `writeExistingFileGuard` | Blocks blind writes to existing files | **Ported (Per-Session + Self-Write Aware)** | `src/guards/write-guard.ts`: Enforces prior read before write/edit per `sessionID`, tracks files created via `write`/`edit` in the same session, and persists `readSet` across plugin hot-reloads. |
| `toolOutputTruncator` | Caps tool outputs at 50KB | **Delegated to OpenCode v2 `ToolOutput.truncate`** | Removed from plugin: OpenCode v2 natively caps all tool outputs at 50 KiB / 2,000 lines and spills full outputs to `~/.local/share/opencode/tool-output/` for recovery. |
| `prometheusMdOnly` | Restricts Prometheus agent to markdown | **Ported Wholesale (1:1)** | `src/guards/prometheus-guard.ts`: Intercepts tool calls targeting non-markdown files when `agent === "prometheus"`. |
| `ulwExecute` / `keywordDetector` | Expands `ulw` keyword into execution prompt | **Ported (Pure OpenCode v2)** | `src/transforms/intent-gate.ts`: Wired to v2 `session.hook("prompt" \| "context")`. |
| `compactionContextInjector` | Injects critical rules post-compaction | **Ported (Pure OpenCode v2)** | `src/transforms/compaction.ts`: Wired to v2 `session.hook("compaction")`. |
| `directoryReadmeInjector` | Injects local `README.md` on file read | **Ported Wholesale (1:1)** | `src/guards/directory-readme-injector.ts`: Walks from read file up to `workspaceRoot` and injects unseen `README.md` files (capped at 12KB). |
| `jsonErrorRecovery` | Appends guidance on JSON tool errors | **Ported Wholesale (1:1)** | `src/guards/json-error-recovery.ts`: Breaks hallucinated retry loops by providing immediate syntax instructions. |
| `agentUsageReminder` | Reminds orchestrator to delegate search | **Ported (Session- & Role-Scoped)** | `src/guards/tool-usage-guard.ts`: Capped at 3 reminders per `sessionID`; skips non-orchestrator roles (`explore`, `librarian`, `oracle`, `metis`, `momus`, `prometheus`, `general`) so subagents and `openchamber_workflow` child sessions are never scolded. |
| `sisyphusJuniorNotepad` | Injects notepad persistence instructions | **Ported (Single-Seam `execute.before`)** | `src/tools/delegate-task.ts` & `src/index.ts`: Prepends `<Category_Context>`, `[SKILL: ...]`, and `[SUBAGENT NOTEPAD DIRECTIVE]` to native `subagent` calls. |
| `goal` / `todoContinuationEnforcer` | Session goal tracking & auto-continuation | **Delegated to OpenChamber Goal Mode** | `boulderContinuation` removed; OpenChamber's native `session-goal` (`goal: true` + out-of-band classifier audit + descendant subagent awareness) handles continuation while `Atlas` provides the checklist execution persona. |
| `interactiveBashSession` | Tracks persistent tmux panes | **Omitted / Left Behind** | OpenChamber provides native integrated PTY terminals and background shell promotion. |
| `modelFallback` / `runtimeFallback` | Model failover on rate limits | **Omitted / Left Behind** | Handled by OpenCode v2 and provider routers. |

---

### Tier 2: Tool Guard Hooks (Including `discipline`-Specific Guards)

| Hook | Function | Status in `discipline` | Implementation & Rationale |
| :--- | :--- | :---: | :--- |
| `notepadWriteGuard` | Blocks overwriting `.omo/notepads/` and `.sisyphus/notepads/` | **Ported Wholesale (1:1)** | `src/guards/notepad-write-guard.ts`: Rejects `write`/`Write` on notepad paths so subagents must append via `edit`. |
| `bashGuard` | Blocks `rm`/`find` and rewrites `grep` $\rightarrow$ `ugrep` | **Added in `discipline`** | `src/guards/bash-guard.ts`: Tokenizes shell segments across pipes/wrappers, blocks `rm` (use `trash-put`) and `find` (use `fd`), and rewrites `grep`/`egrep`/`fgrep` to `ugrep`. |
| `codeModeGuard` | Enforces read-only `GET`/`HEAD` `fetch()` in CodeMode `execute` | **Added in `discipline`** | `src/guards/codemode-guard.ts`: Custom JS lexer inspecting `execute` scripts; blocks `fetch` aliasing, spread args, request bodies, and mutating HTTP methods (`POST`/`PUT`/`PATCH`/`DELETE`). |
| `autoBackgroundPromoter` | Antigravity-style `wait_ms_before_async` promotion via native `session.background` | **Added in `discipline`** | `src/index.ts`: Arms a per-call timer on `shell`/`bash`/`subagent`/`task`; fast calls finish synchronously and clear the timer in `execute.after`, while slow calls invoke OpenCode v2's native `session.background({ sessionID })`. |
| `bashFileReadGuard` | Warns on `cat`/`head`/`tail` in `shell`/`bash` | **Ported (Extended to v2 `shell`)** | Bundled into `src/guards/tool-usage-guard.ts`. |
| `todoDescriptionOverride` | Injects WHERE/WHY/HOW/RESULT into `todowrite` | **Removed (`todowrite` Gone in v2)** | OpenCode v2 removed `todowrite`; step contracts live in `openchamber_knowledge` Plans (`## Steps`) and Project Todos. |
| `commentChecker` | Rejects AI slop comments via AST binary | **Omitted (Prompt Contract Only)** | `sisyphus.md` enforces zero AI slop by prompt contract; runtime `@code-yeongyu/comment-checker` binary omitted to keep the plugin zero-binary. |
| `hashlineReadEnhancer` | Emits `LINE#ID` hashes on read output | **Omitted / Left Behind** | Discarded per ADR 0003 (Python whitespace penalty & 30–40% read token bloat). |
| `teamToolGating` | Blocks `team_*` tools in standard turns | **Omitted / Left Behind** | Team Mode omitted per ADR 0008 in favor of OpenChamber worktrees. |

---

## 3. Tool Inventory & OpenCode v2 / OpenChamber Alignment

| Tool | Category | Status in `discipline` | Implementation & Rationale |
| :--- | :--- | :---: | :--- |
| Augmented Native `subagent` | Category, Role & Skill Delegation | **Unified Single-Seam Augmentation** | `src/tools/delegate-task.ts` & `src/index.ts`: Custom `delegate_task`, `task_status`, and `task_cancel` tools removed. Native `subagent` is augmented in-place with background-by-default description, OpenChamber `routing.json` categories (`trivial`, `research`, `implement`, `hard` + custom categories), `<Category_Context>`, `SKILL.md` injection, and `[SUBAGENT NOTEPAD DIRECTIVE]`. |
| Native `shell` + `autoBackgroundPromoter` | Command & Daemon Execution | **Unified with Native OpenCode v2 & OpenChamber** | Long-running `shell` and `subagent` calls are promoted via native `session.background({ sessionID })`, integrating directly with OpenChamber's `BackgroundShellsStrip`, `stopBackgroundShells`, and `stopSubagent`. |
| `openchamber`, `openchamber_knowledge`, `openchamber_memory`, `openchamber_schedule`, `openchamber_web`, `openchamber_render`, `openchamber_secret`, `openchamber_workflow` | Cross-Session Inspection, Worktrees, Knowledge, Memory & Workflows | **Provided by OpenChamber & Shaped in Prompts** | `sisyphus.md`, `atlas.md`, and `prometheus.md` integrate `openchamber_knowledge` (`## Steps` & DAG todos), `openchamber_workflow` (for $N \ge 5$ fan-outs and `pipeline()` with `openchamber_workflow_answer` JSON schemas), `pr.watch`, `openchamber_secret`, and `openchamber_web`. |
| `write`, `edit`, `read`, `grep`, `glob`, `execute`, `question` | Core Host Tools | **Natively in OpenCode v2** | Guarded by `writeExistingFileGuard`, `notepadWriteGuard`, `prometheusGuard`, `bashGuard`, `codeModeGuard`, and `directoryReadmeInjector`. |

---

## 4. Skills & Planning Frameworks

| Skill / Subsystem | Location | Status in `discipline` | Implementation & Rationale |
| :--- | :--- | :---: | :--- |
| `ulw-plan` | `templates/skills/ulw-plan/` | **Ported & Aligned with `openchamber_knowledge`** | Progressive disclosure (`intent-clear.md`, `intent-unclear.md`, `full-workflow.md`), user gap ledger (`IS-n`/`GAP-n`), dual adversarial review (`momus` + `oracle`), and native `openchamber_knowledge` (`# Title` + `## Steps`) persistence (ADR 0004). |
| `test-discipline` rule | `templates/.omo/rules/test-discipline.md` | **Ported Wholesale (1:1)** | Enforces behavior-driven testing, failing-first proof, characterization baselines, and falsifiable assertions. |
| `boundary-discipline` rule | `templates/.omo/rules/boundary-discipline.md` | **Ported Wholesale (1:1)** | Concentrates validation and parsing strictly at untrusted system boundaries. |
