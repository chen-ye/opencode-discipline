# 4. Progressive-Disclosure Planning Aligned with OpenChamber Project Knowledge

Early in the port, we attempted to simplify planning by letting Prometheus write freeform Markdown plans directly without structured skills. We restored OmO's progressive-disclosure planning skill (`templates/skills/ulw-plan/`), user gap ledger (Affected User, Ideal State `IS-n`, Gap Rows `GAP-n`), and dual adversarial review (`momus` + `oracle`), and unified plan storage with **OpenChamber's native `openchamber_knowledge` Plans (`# Title` + `## Steps`)** (removing the standalone `scripts/scaffold-plan.mjs` script and `.omo/plans/` directory).

## Status

Accepted (Unified with OpenChamber `openchamber_knowledge`)

## Considered Options

- **Freeform Markdown Planning**: Allow Prometheus to draft plans with no structured template or gap ledger. Rejected because planners omit acceptance criteria and fail to trace steps to user outcomes.
- **Parallel `.omo/plans/` Scaffolder (`scripts/scaffold-plan.mjs`)**: Maintain a custom CLI scaffolder writing `## Todos` to `.omo/plans/`. Rejected because OpenChamber's Project Knowledge panel natively manages plans (`kind: "plan"`) and parses live `{ done, total }` progress exclusively from checklists under `## Steps`.
- **Progressive-Disclosure `ulw-plan` + Native `openchamber_knowledge` `## Steps` (Selected)**: Maintain a lean `SKILL.md` (`intent-clear.md`, `intent-unclear.md`, `full-workflow.md`) that persists plans directly via `openchamber_knowledge` (`knowledge.save` with `# Title` + `## Steps` and `knowledge.show`, or `.openchamber/plans/<slug>.md` when repo-shared).

## Consequences

- Plans appear natively in OpenChamber's Project Knowledge panel with live step progress tracking (`## Steps` ticked via `edit`) and explicit `IS-n`/`GAP-n` traceability.
- Dual adversarial review (`momus` + `oracle`) verifies ground-truth file references and runtime edge cases before execution begins.
