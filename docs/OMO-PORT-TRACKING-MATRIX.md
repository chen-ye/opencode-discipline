# OpenCode-Discipline: Architecture & Port Tracking Matrix

This document provides an audited, code-verified record of every agent, lifecycle hook, guard, tool, and skill subsystem in **`opencode-discipline`** aligned with **OpenCode v2** and **OpenChamber**.

---

## 1. Agent Personas (Self-Describing Role Taxonomy)

| Agent ID (`Name`) | Role & Configuration | Status in `discipline` | Implementation & Architectural Rationale |
| :--- | :--- | :---: | :--- |
| **`orchestrator` (`Orchestrator`)** | Primary Lead Orchestrator | **Active** | `templates/.agents/orchestrator.md`: Main orchestrator. Empirical domain priming (Intent Gate, 6-section delegation prompt, native `subagent` vs `openchamber_workflow` routing). |
| **`planner` (`Planner`)** | Strategic Planner | **Active** | `templates/.agents/planner.md`: Primary planner. Constrained by `plannerGuard` strictly to `.md` plan drafting via `openchamber_knowledge` (`## Steps`) or `.openchamber/plans/`. Follows `ulw-plan`. |
| **`executor` (`Executor`)** | Master Execution Driver (temp `0.1`) | **Active** | `templates/.agents/executor.md`: Primary checklist driver. Fast Hydrogen execution driver advancing through `openchamber_knowledge` plan `## Steps` and `ready: true` DAG todos with same-session escalation (`escalate_to_stronger` / `return_to_executor`) to Carbon on unknown unknowns or repeated failures. |
| **`architect` (`Architect`)** | Architecture & Debugging Consultant | **Active** | `templates/.agents/architect.md`: Subagent with `write: deny`, `edit: deny`. High-reasoning consultant for complex architecture, state invariants, and hard bugs (routed to `hard` category by default). |
| **`explore` (`Explore`)** | Contextual Codebase Grep | **Active** | `templates/.agents/explore.md`: Subagent with `write: deny`, `edit: deny`. Fast, read-only reconnaissance mapping local symbols, call sites, and patterns (overrides OpenCode v2's built-in `explore` slot; routed to `research` category by default). |
| **`analyst` (`Analyst`)** | Requirements & Adversarial Plan Consultant | **Active** | `templates/.agents/analyst.md`: Subagent with `write: deny`, `edit: deny`. Clean-context probe for unstated assumptions, scope traps, and edge cases before plan drafting and during dual adversarial plan review alongside `critic` (routed to `hard` category by default; ADR 0005). |
| **`critic` (`Critic`)** | Adversarial Plan Reviewer | **Active** | `templates/.agents/critic.md`: Subagent with `write: deny`, `edit: deny`. Clean-context auditor; performs fresh re-read from disk, verifies `## Steps` and cited files exist on disk, and emits `APPROVE`/`REVISE` (routed to `hard` category by default; ADR 0005). |
| **`librarian` (`Librarian`)** | External Reference Grep | **Active** | `templates/.agents/librarian.md`: Subagent with `write: deny`, `edit: deny`. External doc/OSS research with date awareness, manifest version pinning, sitemap discovery, and GitHub permalinks (routed to `research` category by default; ADR 0006). |
| **`designer` (`Designer`)** | Visual, UI & Spatial Design Specialist | **Active** | `templates/.agents/designer.md`: Write-capable subagent focused on novel layouts, spatial concepts, interactive prototypes, and browser-verified visual execution (routed to `visual-design`, falling back to `hard`). |
| **`reviewer` (`Reviewer`)** | Thorough Code, PR & Diff Auditor | **Active** | `templates/.agents/reviewer.md`: Subagent with `write: deny`, `edit: deny`. Single-pass correctness, security, test-adequacy, and maintainability reviewer (routed to `review`, falling back to `hard`). |
| **`thermos-reviewer` (`Thermos Reviewer`)** | Dual-Pass Handoff Review Orchestrator | **Active** | `templates/.agents/thermos-reviewer.md`: Read-only primary agent (`write: deny`, `edit: deny`, `google/gemini-4-carbon#high`) running dual parallel `architect` Thermos passes for OpenChamber `/handoff-review` and Auto-Review loops. |

---

## 2. Lifecycle Hooks & Runtime Guards (Pure OpenCode v2)

### Tier 1: Session & Context Hooks

| Hook | Function | Status in `discipline` | Implementation & Rationale |
| :--- | :--- | :---: | :--- |
| `writeExistingFileGuard` | Blocks blind writes to existing files | **Ported (Per-Session + Self-Write Aware)** | `src/guards/write-guard.ts`: Enforces prior read before write/edit per `sessionID`, tracks files created via `write`/`edit` in the same session, and persists `readSet` across plugin hot-reloads. |
| `toolOutputTruncator` | Caps tool outputs at 50KB | **Ported (Single-Pass Pre-Advisory)** | `src/guards/output-truncator.ts`: Binary-search UTF-8 truncation at 50KB executed once before post-execution advisories are appended. |
| `plannerGuard` | Restricts Planner agent to markdown | **Ported Wholesale (1:1)** | `src/guards/planner-guard.ts`: Intercepts tool calls targeting non-markdown files when `agent === "planner"`. |
| `intentGate` | Expands `ulw` keyword into execution prompt | **Ported (Pure OpenCode v2)** | `src/transforms/intent-gate.ts`: Wired to v2 `session.hook("prompt" \| "context")`. |
| `compactionPreserver` | Injects critical rules post-compaction | **Ported (Pure OpenCode v2)** | `src/transforms/compaction.ts`: Wired to v2 `session.hook("compaction")`. |
| `directoryReadmeInjector` | Injects local `README.md` on file read | **Ported Wholesale (1:1)** | `src/guards/directory-readme-injector.ts`: Walks from read file up to `workspaceRoot` and injects unseen `README.md` files (capped at 12KB). |
| `jsonErrorRecovery` | Appends guidance on JSON tool errors | **Ported Wholesale (1:1)** | `src/guards/json-error-recovery.ts`: Breaks hallucinated retry loops by providing immediate syntax instructions. |
| `toolUsageGuard` | Reminds orchestrator to delegate search | **Ported (Session- & Role-Scoped)** | `src/guards/tool-usage-guard.ts`: Capped at 3 reminders per `sessionID`; skips non-orchestrator roles (`explore`, `librarian`, `architect`, `analyst`, `critic`, `designer`, `reviewer`, `thermos-reviewer`, `planner`, `general`) so subagents and `openchamber_workflow` child sessions are never scolded. |
| `enrichSubagentArgs` | Injects category, skill, and contract directives | **Ported (Single-Seam `execute.before`)** | `src/tools/delegate-task.ts` & `src/index.ts`: Prepends `[SUBAGENT CONTRACT]` (directing `append_note` + boundary/integrity rules), `<Category_Context>`, and `[SKILL: ...]` to native `subagent` calls. |
| `session-goal` | Session goal tracking & auto-continuation | **Delegated to OpenChamber Goal Mode** | OpenChamber's native `session-goal` (`goal: true` + out-of-band classifier audit + descendant subagent awareness) handles continuation while `Executor` provides the checklist execution persona. |

---

### Tier 2: Tool Guard Hooks

| Hook | Function | Status in `discipline` | Implementation & Rationale |
| :--- | :--- | :---: | :--- |
| `notepadWriteGuard` | Blocks overwriting legacy `.omo/notepads/` | **Soft-Deprecated (Retained for Legacy Safety)** | `src/guards/notepad-write-guard.ts`: Kept active to reject `write`/`Write` on legacy `.omo/notepads/` paths; active working notes now use `append_note` / `read_notes` (`src/tools/notepad-tools.ts`) under `<openchamberDataDir>/notepads/`. |
| `bashGuard` | Blocks `rm`/`find` and rewrites `grep` $\rightarrow$ `ugrep` | **Added in `discipline`** | `src/guards/bash-guard.ts`: Tokenizes shell segments across pipes/wrappers, blocks `rm` (use `trash-put`) and `find` (use `fd`), and rewrites `grep`/`egrep`/`fgrep` to `ugrep`. |
| `codeModeGuard` | Enforces read-only `GET`/`HEAD` `fetch()` in CodeMode `execute` | **Added in `discipline`** | `src/guards/codemode-guard.ts`: Custom JS lexer inspecting `execute` scripts; blocks `fetch` aliasing, spread args, request bodies, and mutating HTTP methods (`POST`/`PUT`/`PATCH`/`DELETE`). |
| `autoBackgroundPromoter` | `wait_ms_before_async` promotion via native `session.background` | **Added in `discipline`** | `src/index.ts`: Arms a per-call timer on `shell`/`bash`/`subagent`/`task`; fast calls finish synchronously and clear the timer in `execute.after`, while slow calls invoke OpenCode v2's native `session.background({ sessionID })`. |
| `escalationGuard` | Same-session `Executor` upgrade (`Hydrogen` ↔ `Carbon`) | **Added in `discipline`** | `src/guards/escalation-guard.ts`: Registers `escalate_to_stronger` / `return_to_executor`, monitors consecutive failures (2-strike gate) and loopback `gemini-decision-1` thrashing signals, switches models mid-turn via `session.switchModel`, and preserves fallback blocking if `switchModel` is unavailable. |

---

## 3. Tool Inventory & OpenCode v2 / OpenChamber Alignment

| Tool | Category | Status in `discipline` | Implementation & Rationale |
| :--- | :--- | :---: | :--- |
| Augmented Native `subagent` | Category, Role & Skill Delegation | **Unified Single-Seam Augmentation** | `src/tools/delegate-task.ts` & `src/index.ts`: Native `subagent` is augmented in-place with background-by-default description, OpenChamber `routing.json` categories (`trivial`, `research`, `implement`, `hard` + custom categories), `<Category_Context>`, `SKILL.md` injection, and `[SUBAGENT CONTRACT]` (pairing with `append_note` / `read_notes`). |
| Native `shell` + `autoBackgroundPromoter` | Command & Daemon Execution | **Unified with Native OpenCode v2 & OpenChamber** | Long-running `shell` and `subagent` calls are promoted via native `session.background({ sessionID })`, integrating directly with OpenChamber's `BackgroundShellsStrip`, `stopBackgroundShells`, and `stopSubagent`. |
| `openchamber`, `openchamber_knowledge`, `openchamber_memory`, `openchamber_schedule`, `openchamber_web`, `openchamber_render`, `openchamber_secret`, `openchamber_workflow` | Cross-Session Inspection, Worktrees, Knowledge, Memory & Workflows | **Provided by OpenChamber & Shaped in Prompts** | `orchestrator.md`, `executor.md`, and `planner.md` integrate `openchamber_knowledge` (`## Steps` & DAG todos), `openchamber_workflow` (for $N \ge 5$ fan-outs and `pipeline()` with `openchamber_workflow_answer` JSON schemas), `pr.watch`, `openchamber_secret`, and `openchamber_web`. |
| `append_note` & `read_notes` | Out-of-Tree Working Notes | **Added in `discipline`** | `src/tools/notepad-tools.ts`: Serialized, worktree-shared working notes stored under `<openchamberDataDir>/notepads/` (`learning`/`decision`/`issue`), callable by read-only subagents and surfaced on compaction. |
| `escalate_to_stronger` & `return_to_executor` | Same-Session Escalation Tools | **Added in `discipline`** | `src/guards/escalation-guard.ts`: Role-scoped tools on `Executor` for handing ambiguous or failing steps up to `Carbon#high` and returning to `Hydrogen`. |
| `write`, `edit`, `read`, `grep`, `glob`, `execute`, `question` | Core Host Tools | **Natively in OpenCode v2** | Guarded by `writeExistingFileGuard`, `notepadWriteGuard`, `plannerGuard`, `bashGuard`, `codeModeGuard`, `directoryReadmeInjector`, and `outputTruncator`. |

---

## 4. Skills & Planning Frameworks

| Skill / Subsystem | Location | Status in `discipline` | Implementation & Rationale |
| :--- | :--- | :---: | :--- |
| `ulw-plan` | `templates/skills/ulw-plan/` | **Ported & Aligned with `openchamber_knowledge`** | Progressive disclosure (`intent-clear.md`, `intent-unclear.md`, `full-workflow.md`), user gap ledger (`IS-n`/`GAP-n`), dual adversarial review (`analyst` + `critic`), and native `openchamber_knowledge` (`# Title` + `## Steps`) persistence (ADR 0004). |
| `test-discipline` rule | `templates/.omo/rules/test-discipline.md` | **Ported Wholesale (1:1)** | Enforces behavior-driven testing, failing-first proof, characterization baselines, and falsifiable assertions. |
| `boundary-discipline` rule | `templates/.omo/rules/boundary-discipline.md` | **Ported Wholesale (1:1)** | Concentrates validation and parsing strictly at untrusted system boundaries. |
