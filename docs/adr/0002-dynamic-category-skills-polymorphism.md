# 2. Dynamic Category × Skills Delegation Over Static Subagent Combinatorics

Instead of defining dozens of static subagent files for every permutation of model tier and skill (e.g., `quick-frontend.md`, `ultrabrain-playwright.md`), we ported OmO's dynamic delegation formula 1:1 into `src/tools/delegate-task.ts`: `Subagent = Category [Model Tier] × ∑ Skills [Injected Markdown]`. Static `.agents/` definitions are reserved strictly for invariant cognitive personas (`sisyphus`, `prometheus`, `atlas`, `oracle`, `explore`, `metis`, `momus`, `librarian`), while general implementation work is delegated dynamically.

## Status

Accepted

## Considered Options

- **Static Subagent Proliferation**: Create an `.agents/` file for every category and common domain. Rejected because it causes a combinatorial explosion of near-identical agent definitions and clutters the UI agent picker.
- **Single Monolithic Subagent**: Delegate all tasks to one generic worker with no model tuning. Rejected because trivial tasks should run on fast, cheap models (`claude-3-5-haiku` / `gemini-flash`) while hard algorithms require frontier models (`claude-3-opus` / `gpt-5`).
- **Dynamic Category × Skills Polymorphism (Selected, Ported 1:1)**: Map categories to model ladders in `src/types.ts` and resolve domain guidance from `.agents/skills/` at dispatch time.

## Consequences

- The `delegate_task` tool can dynamically inject any skill from `.agents/skills/` into an isolated child session.
- Subagent sessions stay clean, receiving only the specific domain directives requested by the orchestrator.
