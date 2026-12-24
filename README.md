# opencode-discipline

`opencode-discipline` is a deterministic OpenCode v2 plugin and agent orchestration framework designed for rigorous engineering, strict tool guards, OpenChamber workflow integration, and zero-token local testing.

---

## Architecture Overview

`opencode-discipline` extends OpenCode v2 and OpenChamber with lifecycle hooks, safety guards, and specialized agent personas. Built on Bun and TypeScript, the architecture is structured into:

- **Pure OpenCode v2 Plugin Core**: Clean `define()` entrypoint (`src/index.ts` & root `index.ts` facade) hooking `v2Ctx.tool.transform`, `v2Ctx.tool.hook("execute.before" | "execute.after")`, `v2Ctx.session.hook("context")`, and `v2Ctx.agent.transform`.
- **Lean, Deterministic Guards**: Per-session Write-Before-Read protection with `{ mtimeMs, size }` staleness checks across reused Squad sessions (`src/guards/write-guard.ts`), Bash command guard (`rm`/`find` `GuardViolationError` + wrapper-aware, command-token-scoped `grep`/`egrep`/`fgrep` $\rightarrow$ `ugrep` rewrite + `&` splitting), Code Mode read-only `fetch()` guard, `executor` escalation guard with non-blocking Squad worker nudges, and `detectWaitingForInput` interactive stdin prompt detection for `shell`/`bash`. Post-execution advisories use `src/utils/tool-result-text.ts` without custom truncation—OpenCode `v2.6.7` handles 50KB head-tail truncation natively.
- **Self-Contained Personas & Augmented Native `subagent`**: 12 self-describing personas loaded via `src/agents/loader.ts` (with `gray-matter` `{}` cache-isolation fix) — [`Orchestrator`](templates/.agents/orchestrator.md), [`Lead`](templates/.agents/lead.md), [`Planner`](templates/.agents/planner.md), [`Executor`](templates/.agents/executor.md), [`Thermos Reviewer`](templates/.agents/thermos-reviewer.md), [`Architect`](templates/.agents/architect.md), [`Explore`](templates/.agents/explore.md), [`Analyst`](templates/.agents/analyst.md), [`Critic`](templates/.agents/critic.md), [`Librarian`](templates/.agents/librarian.md), [`Designer`](templates/.agents/designer.md), [`Reviewer`](templates/.agents/reviewer.md) — plus single-seam augmentation of OpenCode v2's native `subagent` tool backed by OpenChamber's `<dataDir>/routing.json` (`trivial`, `research`, `implement`, `hard` + user custom categories).
- **OpenChamber Native Squads, Workflows & Knowledge**: 3-tier routing across native `subagent`, **OpenChamber Squads** (`squad.*`), and `openchamber_workflow` (`parallel()` / `pipeline()` with JSON `schema`), alongside `openchamber_knowledge` Plans (`# Title` + `## Steps`) & DAG Todos, `wait.start` (`source: "pr"`), `openchamber_secret`, and `openchamber_web`.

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
2. **3-Tier Delegation (`subagent` vs. OpenChamber Squads vs. `openchamber_workflow`)**:
   - **Native `subagent`**: Used for 1–4 immediate/heterogeneous lanes, specialist consultations, and conversational `sessionID` continuation.
   - **OpenChamber Squads (`tools.openchamber` `squad.*`)**: Used for interdependent multi-role DAGs in a shared checkout needing scheduling (`dependsOn` / `dependencyConditions`), exclusive `resources` locks, rework loops (`verifies` / `maxRework`), `squad.knowledge`, and `squad.message`.
   - **`openchamber_workflow`**: Offered for $N \ge 5$ homogeneous fan-out items or fixed `pipeline()` runs with per-phase models (`models.list`) and JSON `schema` with isolated child state.
3. **Plans (`## Steps`), DAG Todos & Goal Mode**: `Planner` authors plans via `openchamber_knowledge` (`kind: "plan"` with `# Title` + `## Steps` and `knowledge.show`), while `Executor` ticks `- [x]` steps via `edit` and advances through `ready: true` DAG todos under OpenChamber's `session-goal` runtime.
4. **Git Worktrees, PR Waits, Secrets & Browser QA**: Agents use `session.moveToWorktree` (`carry`), `work.name`, `session.link`, `wait.start` (`source: "pr"`), `openchamber_secret` (`secret.request`), and `openchamber_web` (`browser.*`).

---

## Feature Matrix

| Feature | Component | Description |
|---|---|---|
| **Write-Before-Read Guard** | `src/guards/write-guard.ts` | Per-session read tracking with `{ mtimeMs, size }` staleness checks across reused Squad sessions; enforces prior read before modifying existing files, tracks same-session writes, and persists snapshots across hot reload via `Symbol.for("opencode-discipline.readStats")`. |
| **Bash Command Guard** | `src/guards/bash-guard.ts` | Throws `GuardViolationError` on `rm` (use `trash-put`) and `find` (use `fd`), handles wrapper flags (`env`/`sudo`), rewrites command-token-scoped `grep`/`egrep`/`fgrep` to `ugrep`, and splits chained commands including `&`. |
| **Code Mode Fetch Guard** | `src/guards/codemode-guard.ts` | Statically verifies that `fetch()` inside Code Mode `execute` scripts is strictly read-only (`GET`/`HEAD` without body). |
| **Escalation Guard** | `src/guards/escalation-guard.ts` | Registers `escalate_to_stronger` / `return_to_executor` for `executor` with Helium↔Carbon `session.switchModel` (falling back to `GuardViolationError` if unavailable); inside OpenChamber Squad workers, runs non-blocking `gemini-decision-2` / 2-strike `openchamber_report` nudges (never `switchModel` or blocking), with read-only `openchamber` action filtering. |
| **OpenChamber Subagent Routing** | `src/tools/delegate-task.ts` | Boundary-parses OpenChamber `routing.json` & `settings.json`, non-destructively augments native `subagent` with `category`/`skills`, and injects `<Category_Context>` + `SKILL.md` + a clean `[SUBAGENT CONTRACT]` (with no legacy notepad directives or `openchamber_knowledge`/`openchamber_memory` bans). |
| **Tool Result Text Helper** | `src/utils/tool-result-text.ts` | Small text-transform helper for appending post-execution advisories across string/content-part tool results. Performs no custom truncation (OpenCode `v2.6.7` handles 50KB head-tail truncation natively). |
| **Interactive Stdin Detector** | `src/index.ts` (`detectWaitingForInput`) | Detects interactive stdin prompts at the tail of `shell`/`bash` output and appends a non-interactive flag warning. |
| **Markdown Agent Loader** | `src/agents/loader.ts` | Self-contained Markdown + YAML frontmatter loader with `sanitizeFrontmatter` fallback, `{{section:...}}` expansion, and `gray-matter` `{}` cache-isolation fix. |
| **Planner Markdown-Only Enforcement** | `templates/.agents/planner.md` + `src/index.ts` | Native frontmatter `permissions` (denies `*`, allows `*.md` and `*.markdown`) backed by a 10-line `execute.before` check in `src/index.ts` so global/scoped `opencode.json` allow rules cannot bypass it. |
| **Explore Built-In Read-Only** | `templates/.agents/explore.md` | Relies on OpenCode's built-in read-only permissions with no redundant frontmatter permission rules. |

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
  - [`orchestrator.md`](templates/.agents/orchestrator.md) — Slim non-Lead coordinator with Intent Gate and 3-tier routing (`subagent` vs. **OpenChamber Squads** via `squad.*` vs. `openchamber_workflow`).
  - [`lead.md`](templates/.agents/lead.md) — Primary agent for OpenChamber Lead sessions (`metadata.openchamber.lead`), sharing `intent-gate`, `squad-routing`, `orchestration-invariants`, and `reporting-integrity` sections with `orchestrator.md`.
  - [`planner.md`](templates/.agents/planner.md) — Strategic planning and specification consultant with native frontmatter `permissions` (plus `execute.before` defense-in-depth in `src/index.ts`) enforcing `.md`/`.markdown`-only edits.
  - [`executor.md`](templates/.agents/executor.md) — Unyielding, low-temperature checklist execution driver.
  - [`thermos-reviewer.md`](templates/.agents/thermos-reviewer.md) — Read-only dual-pass Thermos review orchestrator for OpenChamber handoff and Auto-Review loops.
- **Specialized Subagents**:
  - [`architect.md`](templates/.agents/architect.md) — Read-only high-reasoning consultant for complex architecture, state invariants, and hard bugs.
  - [`explore.md`](templates/.agents/explore.md) — Contextual codebase grep relying on OpenCode's built-in read-only permissions (no redundant frontmatter rules).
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
