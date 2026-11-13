# opencode-discipline

`opencode-discipline` is a deterministic OpenCode v2 plugin and agent orchestration framework designed for rigorous engineering, strict tool guards, OpenChamber workflow integration, and zero-token local testing.

---

## Architecture Overview

`opencode-discipline` extends OpenCode v2 and OpenChamber with lifecycle hooks, safety guards, and specialized agent personas. Built on Bun and TypeScript, the architecture is structured into:

- **Pure OpenCode v2 Plugin Core**: Clean `define()` entrypoint (`src/index.ts` & root `index.ts` facade) hooking `v2Ctx.tool.transform`, `v2Ctx.tool.hook("execute.before" | "execute.after")`, `v2Ctx.session.hook("prompt" | "context" | "compaction")`, and `v2Ctx.agent.transform`.
- **Guards & Truncators**: Per-session Write-Before-Read protection (with self-write tracking and hot-reload persistence), Legacy Append-Only Notepad Guard (soft-deprecated for `.omo/notepads/` compatibility), Bash command guard (`rm`/`find` blocking + `grep` $\rightarrow$ `ugrep` rewrite), Code Mode read-only `fetch()` guard, single-pass 50KB output truncator, role- and session-scoped `toolUsageGuard`, Planner Markdown-only guard, and IntentGate `ulw` keyword detection.
- **Augmented Native `subagent` & OpenChamber Routing**: 11 self-describing personas ([`Orchestrator`](templates/.agents/orchestrator.md), [`Planner`](templates/.agents/planner.md), [`Executor`](templates/.agents/executor.md), [`Thermos Reviewer`](templates/.agents/thermos-reviewer.md), [`Architect`](templates/.agents/architect.md), [`Explore`](templates/.agents/explore.md), [`Analyst`](templates/.agents/analyst.md), [`Critic`](templates/.agents/critic.md), [`Librarian`](templates/.agents/librarian.md), [`Designer`](templates/.agents/designer.md), [`Reviewer`](templates/.agents/reviewer.md)), single-seam augmentation of OpenCode v2's native `subagent` tool backed by OpenChamber's `<dataDir>/routing.json` (`trivial`, `research`, `implement`, `hard` + user custom categories), background-by-default execution, out-of-tree working note tools (`append_note` / `read_notes`), and `wait_ms_before_async` auto-backgrounding via native `session.background`.
- **OpenChamber Native Workflows & Knowledge**: First-class routing for `openchamber_knowledge` Plans (`# Title` + `## Steps` live progress tracking) & DAG Todos (`planId`, `dependsOn`, `ready: true`), `openchamber_workflow` (high-fan-out `parallel()` and `pipeline()` runs with `openchamber_workflow_answer` JSON Schema validation and isolated child state), `pr.watch`, `openchamber_secret`, and `openchamber_web`.

---

## Installation

Install `opencode-discipline` in your workspace or configure it as a local OpenCode v2 plugin:

```bash
bun add opencode-discipline
```

Or clone and link locally for plugin development:

```bash
bun install
bun run typecheck
```

---

## OpenCode v2 Configuration

Configure `opencode-discipline` via `.opencode/opencode.json` or `opencode.jsonc` in your project root:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-discipline"]
}
```

---

## OpenChamber Integration Guide

`opencode-discipline` is designed to shape and guide OpenChamber's native workflow surfaces without parallel plugin reimplementations:

1. **OpenChamber Auto-Routing Categories (`routing.json`)**: Native `subagent` calls resolve `category` (`trivial`, `research`, `implement`, `hard`, or custom categories in `~/.config/openchamber/routing.json`) and specialist agent defaults (`explore`/`librarian` $\rightarrow$ `research`, `architect`/`analyst`/`critic` $\rightarrow$ `hard`, `designer` $\rightarrow$ `visual-design`, `reviewer` $\rightarrow$ `review`, falling back to `hard`) to the user's configured `providerID/modelID#variant` and inject `<Category_Context>`.
2. **`subagent` vs. `openchamber_workflow` Boundary**:
   - **Native `subagent`**: Used for 1–4 immediate/heterogeneous tasks, specialist consultations, and tasks requiring conversational `sessionID` continuation.
   - **`openchamber_workflow`**: Offered for $N \ge 5$ homogeneous fan-out items or multi-stage `pipeline()` runs, passing explicit `opencode-discipline` agents (`explore`, `architect`, `critic`), per-phase models (`models.list`), and JSON `schema` (`openchamber_workflow_answer`) with isolated child state.
3. **Plans (`## Steps`), DAG Todos & Goal Mode**: `Planner` authors plans via `openchamber_knowledge` (`kind: "plan"` with `# Title` + `## Steps` and `knowledge.show`), while `Executor` ticks `- [x]` steps via `edit` and advances through `ready: true` DAG todos under OpenChamber's `session-goal` runtime.
4. **Git Worktrees, Secrets & Browser QA**: Agents use `session.moveToWorktree` (`carry`), `work.name`, `session.link`, `pr.watch`, `openchamber_secret` (`secret.request`), and `openchamber_web` (`browser.*`).

---

## Feature Matrix

| Feature | Component | Description |
|---|---|---|
| **Write-Before-Read Guard** | `src/guards/write-guard.ts` | Per-session read tracking; intercepts file writes/edits, enforces prior read, and tracks files created in the same session. |
| **Append-Only Notepad Guard (Legacy)** | `src/guards/notepad-write-guard.ts` | Soft-deprecated safety guard: blocks `write` overwrites to legacy `.omo/notepads/` files, enforcing append-only `edit` operations. |
| **Bash Command Guard** | `src/guards/bash-guard.ts` | Blocks `rm` (use `trash-put`) and `find` (use `fd`), and rewrites `grep`/`egrep`/`fgrep` to `ugrep`. |
| **Code Mode Fetch Guard** | `src/guards/codemode-guard.ts` | Statically verifies that `fetch()` inside Code Mode `execute` scripts is strictly read-only (`GET`/`HEAD` without body). |
| **50KB Output Truncator** | `src/guards/output-truncator.ts` | Truncates oversized tool outputs once before post-execution advisories are appended. |
| **Role-Scoped Tool Usage Guard** | `src/guards/tool-usage-guard.ts` | Warns on `cat`/`head`/`tail` in `shell`/`bash` and caps search reminders at 3 per orchestrator session while skipping subagent roles. |
| **Planner Markdown Guard** | `src/guards/planner-guard.ts` | Strictly restricts Planner agent file modifications to `.md` / `.markdown` files. |
| **IntentGate `ulw`** | `src/transforms/intent-gate.ts` | Detects ultrawork keywords and injects execution directives in OpenCode v2 `prompt` and `context` hooks. |
| **Compaction Context Preserver** | `src/transforms/compaction.ts` | Preserves critical discipline directives across OpenCode v2 session compaction events. |
| **Out-of-Tree Notepad Tools** | `src/tools/notepad-tools.ts` | Serialized `append_note` and `read_notes` tools stored under `<openchamberDataDir>/notepads/` (callable by read-only subagents and surfaced across compaction). |
| **Same-Session Escalation Guard** | `src/guards/escalation-guard.ts` | Registers `escalate_to_stronger` / `return_to_executor` for `Executor`, auto-escalates via `session.switchModel` on 2-strike failures or `gemini-decision-1` thrashing checks, and falls back to `GuardViolationError` if `switchModel` is unavailable. |
| **OpenChamber Subagent Routing** | `src/tools/delegate-task.ts` | Boundary-parses OpenChamber `routing.json` & `settings.json`, augments native `subagent`, flips default `background` to `true`, and injects `<Category_Context>` + `SKILL.md` + `[SUBAGENT CONTRACT]`. |
| **Native Auto-Backgrounding** | `src/index.ts` | `wait_ms_before_async` / `autoBackgroundMs` timer promoting slow `shell` and `subagent` calls via native `session.background`. |
| **Directory README Injector** | `src/guards/directory-readme-injector.ts` | Injects local `README.md` context when submodules or files are read. |

---

## Documentation Index

### 1. Porting & Architecture Decisions (`docs/`)
- **[Porting & Architecture Tracking Matrix](docs/OMO-PORT-TRACKING-MATRIX.md)**: Audited item-by-item status across agents, hooks, guards, tools, and skills.
- **[Architecture Decision Records (ADRs)](docs/adr/)**:
  - [ADR 0001: Empirical Domain Priming over Narrative Lore](docs/adr/0001-empirical-domain-priming-over-narrative-lore.md)
  - [ADR 0002: Augmented Native `subagent` & OpenChamber `routing.json` Polymorphism](docs/adr/0002-dynamic-category-skills-polymorphism.md)
  - [ADR 0003: Discarding Hashline for Whitespace-Tolerant Replacement](docs/adr/0003-discarding-hashline-for-whitespace-tolerant-replacement.md)
  - [ADR 0004: Progressive-Disclosure Planning Aligned with OpenChamber Project Knowledge](docs/adr/0004-restoration-of-progressive-disclosure-planning.md)
  - [ADR 0005: Epistemic Context Isolation for Plan Subagents](docs/adr/0005-epistemic-context-isolation-for-plan-consultant-and-review-subagents.md)
  - [ADR 0006: Decoupling Internal Reconnaissance from External Reference Grep](docs/adr/0006-decoupling-internal-reconnaissance-from-external-reference-grep.md)
  - [ADR 0007: Bifurcation of OpenChamber Goal Mode Continuation & Executor Driver](docs/adr/0007-bifurcation-of-continuation-trigger-and-atlas-execution-driver.md)
  - [ADR 0008: Discarding Tmux Team Mode for OpenChamber Worktrees](docs/adr/0008-discarding-tmux-team-mode-for-openchamber-worktrees.md)
  - [ADR 0009: Harmonized Root Index Facade for OpenCode v2](docs/adr/0009-harmonized-root-index-facade-for-opencode-v2.md)

### 2. Specialized Agent Personas (`templates/.agents/`)
- **Primary Execution & Review Drivers**:
  - [`orchestrator.md`](templates/.agents/orchestrator.md) — Lead orchestrator and verifier with Intent Gate.
  - [`planner.md`](templates/.agents/planner.md) — Markdown-only strategic planning and specification consultant.
  - [`executor.md`](templates/.agents/executor.md) — Unyielding, low-temperature checklist execution driver.
  - [`thermos-reviewer.md`](templates/.agents/thermos-reviewer.md) — Read-only dual-pass Thermos review orchestrator for OpenChamber handoff and Auto-Review loops.
- **Specialized Subagents**:
  - [`architect.md`](templates/.agents/architect.md) — Read-only high-reasoning consultant for complex architecture, state invariants, and hard bugs.
  - [`explore.md`](templates/.agents/explore.md) — Read-only contextual codebase grep for repository structure and pattern mapping.
  - [`analyst.md`](templates/.agents/analyst.md) — Pre-planning ambiguity and intent discovery probe.
  - [`critic.md`](templates/.agents/critic.md) — Adversarial plan critic verifying task executability and ground-truth disk references.
  - [`librarian.md`](templates/.agents/librarian.md) — External reference grep for documentation, versioned APIs, and GitHub permalinks.
  - [`designer.md`](templates/.agents/designer.md) — Write-capable visual, UI, and spatial design specialist for novel layouts, prototypes, and browser-verified execution.
  - [`reviewer.md`](templates/.agents/reviewer.md) — Read-only code, PR, and diff reviewer auditing correctness, security, tests, and maintainability.

### 3. Planning Skills (`templates/skills/`)
- **[`ulw-plan`](templates/skills/ulw-plan/SKILL.md)** — Progressive-disclosure planning skill aligned with `openchamber_knowledge`:
  - [`intent-clear.md`](templates/skills/ulw-plan/references/intent-clear.md) — Fast-path planning for well-scoped objectives.
  - [`intent-unclear.md`](templates/skills/ulw-plan/references/intent-unclear.md) — Scope-probing and default adoption for ambiguous goals.
  - [`full-workflow.md`](templates/skills/ulw-plan/references/full-workflow.md) — Comprehensive plan generation with user gap ledgers and `## Steps`.

### 4. Engineering Invariant Rules (`templates/.omo/rules/`)
- **[`test-discipline.md`](templates/.omo/rules/test-discipline.md)** — Behavior-driven testing without mocks for core business logic.
- **[`boundary-discipline.md`](templates/.omo/rules/boundary-discipline.md)** — System boundary validation and total internal functions.

---

## Running Black-Box E2E Tests

Verify correctness and system integrity with zero API token cost using Bun test:

```bash
bun test
```

For typechecking and lint verification:

```bash
bun run typecheck
bun run lint
```
