# opencode-discipline

`opencode-discipline` is a high-performance, deterministic OpenCode plugin and agent orchestration framework designed for rigorous engineering, strict tool guards, and zero-token local testing.

---

## Architecture Overview

`opencode-discipline` extends OpenCode with robust lifecycle hooks, safety guards, and specialized agent personas. Built on Bun and TypeScript, the architecture is structured into:

- **Plugin Core**: Staged initialization, Zod configuration validation, and 12 OpenCode hook handlers (`config`, `tool`, `tool.definition`, `chat.message`, `chat.params`, `chat.headers`, `command.execute.before`, `event`, `tool.execute.before`, `tool.execute.after`, compaction preservation, and auto-continuation).
- **Guards & Truncators**: Write-before-read protection, 50KB output truncator, Prometheus Markdown-only guard, and IntentGate keyword detection.
- **Agent Orchestration**: Specialized roles (`Sisyphus`, `Prometheus`, `Oracle`, `Explore`) with canonical sorting and dynamic category-to-skill delegation.

---

## Installation

Install `opencode-discipline` in your workspace or configure it as a local OpenCode plugin:

```bash
bun add opencode-discipline
```

Or clone and link locally for plugin development:

```bash
bun install
bun run build
```

---

## OpenCode Configuration

Configure `opencode-discipline` via `.opencode/opencode.json` or `opencode.jsonc` in your project root:

```jsonc
{
  "$schema": "https://raw.githubusercontent.com/code-yeongyu/opencode-discipline/main/assets/opencode-discipline.schema.json",
  "plugins": ["opencode-discipline"],
  "opencode_discipline": {
    "enabled": true,
    "hashline_edit": true,
    "output_truncator_limit_kb": 50,
    "prometheus_md_only": true,
    "goal": {
      "enabled": true
    }
  }
}
```

---

## OpenChamber Integration Guide

OpenChamber provides a seamless environment for running `opencode-discipline` with zero token cost and robust isolation:

1. **Git Worktrees**: All development and task execution occur in fresh, task-owned git worktrees to keep your main branch pristine.
2. **Local Testing Harness**: Run end-to-end black-box tests against mock providers (`bun test`) without consuming any live API keys or tokens.
3. **Review & Governance**: Built-in rules (`test-discipline.md`, `boundary-discipline.md`) automatically enforce strict system boundary validation and behavior-driven testing.

---

## Feature Matrix

| Feature | Description |
|---|---|
| **Write-Before-Read Protection** | Intercepts file writes and enforces prior reading (`write-existing-file-guard`). |
| **50KB Output Truncator** | Automatically truncates oversized tool outputs to prevent context window saturation. |
| **Prometheus Markdown Guard** | Strictly restricts Prometheus agent modifications to `.md` specification files. |
| **IntentGate `ulw`** | Detects ultrawork keywords and injects mode-specific execution prompts. |
| **Compaction Context Preserver** | Preserves critical state and todo lists across session compaction events. |
| **Boulder Auto-Continuation** | Automatically resumes task execution loops after compaction and idle events. |
| **Dynamic Category $\times$ Skill Delegation** | Routes delegated tasks across specialized agent categories and skill registries. |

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
