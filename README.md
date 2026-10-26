# opencode-discipline

`opencode-discipline` is a high-performance, deterministic OpenCode plugin and agent orchestration framework designed for rigorous engineering, strict tool guards, and zero-token local testing.

---

## Architecture Overview

`opencode-discipline` extends OpenCode with robust lifecycle hooks, safety guards, and specialized agent personas. Built on Bun and TypeScript, the architecture is structured into:

- **Plugin Core**: Staged initialization, clean 1st-party typing (`Plugin`, `PluginInput`, `Hooks` from `@opencode-ai/plugin`), and dual V1/V2 lifecycle support (`setup` and `server`).
- **Guards & Truncators**: Per-session Write-Before-Read protection, Append-Only Notepad Guard, Bash command guard (`rm`/`find` blocking + `grep` $\rightarrow$ `ugrep` rewrite), Code Mode read-only `fetch()` guard, 50KB structured output truncator, Prometheus Markdown-only guard, and IntentGate keyword detection.
- **Agent Orchestration**: 8 specialized personas ([`Sisyphus`](templates/.agents/sisyphus.md), [`Prometheus`](templates/.agents/prometheus.md), [`Atlas`](templates/.agents/atlas.md), [`Oracle`](templates/.agents/oracle.md), [`Explore`](templates/.agents/explore.md), [`Metis`](templates/.agents/metis.md), [`Momus`](templates/.agents/momus.md), [`Librarian`](templates/.agents/librarian.md)), dynamic Category × Skills delegation unified with native OpenCode v2 `subagent`, and Antigravity-style `wait_ms_before_async` auto-backgrounding via native `session.background`.
- **Architectural Documentation**: Complete tracking matrix and codified Architecture Decision Records ([`docs/`](docs/)).

---

## Installation

Install `opencode-discipline` in your workspace or configure it as a local OpenCode plugin:

```bash
bun add opencode-discipline
```

Or clone and link locally for plugin development:

```bash
bun install
bun run typecheck
```

---

## OpenCode Configuration

Configure `opencode-discipline` via `.opencode/opencode.json` or `opencode.jsonc` in your project root:

```jsonc
{
  "$schema": "https://raw.githubusercontent.com/code-yeongyu/opencode-discipline/main/assets/opencode-discipline.schema.json",
  "plugin": ["opencode-discipline"],
  "opencode_discipline": {
    "enabled": true,
    "write_guard_enabled": true,
    "notepad_guard_enabled": true,
    "output_truncator_limit_kb": 50,
    "prometheus_md_only": true,
    "intent_gate_enabled": true,
    "bash_guard_enabled": true,
    "codemode_guard_enabled": true
  }
}
```

---

## OpenChamber Integration Guide

OpenChamber provides a seamless environment for running `opencode-discipline` with zero token cost and robust isolation:

1. **Git Worktrees & Session Control**: Agents reference OpenChamber's native `openchamber` (`session.list`, `session.messages`, `session.status`, `session.create`/`send` with `returnResult: true`, `session.moveToWorktree`, `work.name`), `openchamber_knowledge`, and `openchamber_memory` tools directly.
2. **Goal Mode & Atlas Driver**: OpenChamber's native `session-goal` runtime manages autonomous turn continuation and descendant subagent waiting, while `Atlas` provides the low-temperature checklist execution persona.
3. **Local Testing Harness**: Run end-to-end black-box tests against mock providers (`bun test`) without consuming any live API keys or tokens.
4. **Review & Governance**: Built-in rules (`test-discipline.md`, `boundary-discipline.md`) automatically enforce strict system boundary validation and behavior-driven testing.

---

## Feature Matrix

| Feature | Component | Description |
|---|---|---|
| **Write-Before-Read Guard** | `src/guards/write-guard.ts` | Per-session read tracking; intercepts file writes/edits and enforces prior read with workspace path canonicalization. |
| **Append-Only Notepad Guard** | `src/guards/notepad-write-guard.ts` | Blocks `write` overwrites to `.omo/notepads/` and `.sisyphus/notepads/`, enforcing append-only `edit` operations. |
| **Bash Command Guard** | `src/guards/bash-guard.ts` | Blocks `rm` (use `trash-put`) and `find` (use `fd`), and rewrites `grep`/`egrep`/`fgrep` to `ugrep`. |
| **Code Mode Fetch Guard** | `src/guards/codemode-guard.ts` | Statically verifies that `fetch()` inside Code Mode `execute` scripts is strictly read-only (`GET`/`HEAD` without body). |
| **50KB Output Truncator** | `src/guards/output-truncator.ts` | Automatically truncates oversized tool outputs to prevent context window saturation. |
| **Prometheus Markdown Guard** | `src/guards/prometheus-guard.ts` | Strictly restricts Prometheus agent modifications to `.md` plan and documentation files. |
| **IntentGate `ulw`** | `src/transforms/intent-gate.ts` | Detects ultrawork keywords and injects mode-specific execution directives across v1 and v2 session hooks. |
| **Compaction Context Preserver** | `src/transforms/compaction.ts` | Preserves critical discipline directives across v1 and v2 session compaction events. |
| **Category × Skill Delegation** | `src/tools/delegate-task.ts` | Unified with native `subagent`: maps categories (`quick`, `deep`, etc.) to models and injects skill + notepad directives. |
| **Native Auto-Backgrounding** | `src/index.ts` | Antigravity-style `wait_ms_before_async` / `autoBackgroundMs` timer promoting slow `shell` and `subagent` calls via native `session.background`. |
| **Directory README Injector** | `src/guards/directory-readme-injector.ts` | Injects local `README.md` context when submodules or files are read. |

---

## Documentation Index

### 1. Porting & Architecture Decisions (`docs/`)
- **[OmO 5.x to OpenCode-Discipline Tracking Matrix](docs/OMO-PORT-TRACKING-MATRIX.md)**: Audited item-by-item status across agents, hooks, guards, tools, and skills.
- **[Architecture Decision Records (ADRs)](docs/adr/)**:
  - [ADR 0001: Empirical Domain Priming over Narrative Lore](docs/adr/0001-empirical-domain-priming-over-narrative-lore.md)
  - [ADR 0002: Dynamic Category × Skills Delegation](docs/adr/0002-dynamic-category-skills-polymorphism.md)
  - [ADR 0003: Discarding Hashline for Whitespace-Tolerant Replacement](docs/adr/0003-discarding-hashline-for-whitespace-tolerant-replacement.md)
  - [ADR 0004: Restoration of Progressive-Disclosure Planning](docs/adr/0004-restoration-of-progressive-disclosure-planning.md)
  - [ADR 0005: Epistemic Context Isolation for Plan Subagents](docs/adr/0005-epistemic-context-isolation-for-plan-consultant-and-review-subagents.md)
  - [ADR 0006: Decoupling Internal Reconnaissance from External Reference Grep](docs/adr/0006-decoupling-internal-reconnaissance-from-external-reference-grep.md)
  - [ADR 0007: Bifurcation of Continuation Trigger & Atlas Execution Driver](docs/adr/0007-bifurcation-of-continuation-trigger-and-atlas-execution-driver.md)
  - [ADR 0008: Discarding Tmux Team Mode for OpenChamber Worktrees](docs/adr/0008-discarding-tmux-team-mode-for-openchamber-worktrees.md)
  - [ADR 0009: Harmonized Root Index Facade for OpenCode v2](docs/adr/0009-harmonized-root-index-facade-for-opencode-v2.md)

### 2. Specialized Agent Personas (`templates/.agents/`)
- **Primary Execution Drivers**:
  - [`sisyphus.md`](templates/.agents/sisyphus.md) — Lead orchestrator and verifier with Intent Gate.
  - [`prometheus.md`](templates/.agents/prometheus.md) — Markdown-only strategic planning and specification interviewer.
  - [`atlas.md`](templates/.agents/atlas.md) — Unyielding, low-temperature checklist execution driver.
- **Epistemically Isolated Subagents**:
  - [`oracle.md`](templates/.agents/oracle.md) — Read-only high-reasoning consultant for complex architecture, state invariants, and hard bugs.
  - [`explore.md`](templates/.agents/explore.md) — Read-only contextual codebase grep for repository structure and pattern mapping.
  - [`metis.md`](templates/.agents/metis.md) — Pre-planning ambiguity and intent discovery probe.
  - [`momus.md`](templates/.agents/momus.md) — Adversarial plan critic verifying task executability and ground-truth disk references.
  - [`librarian.md`](templates/.agents/librarian.md) — External reference grep for documentation, versioned APIs, and GitHub permalinks.

### 3. Planning Skills & Scaffolders (`templates/skills/`)
- **[`ulw-plan`](templates/skills/ulw-plan/SKILL.md)** — Battle-tested 4-tier progressive-disclosure planning skill:
  - [`intent-clear.md`](templates/skills/ulw-plan/references/intent-clear.md) — Fast-path planning for well-scoped objectives.
  - [`intent-unclear.md`](templates/skills/ulw-plan/references/intent-unclear.md) — Scope-probing and user interviewing for ambiguous goals.
  - [`full-workflow.md`](templates/skills/ulw-plan/references/full-workflow.md) — Comprehensive plan generation with user gap ledgers.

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
