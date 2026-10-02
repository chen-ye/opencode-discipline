# 4. Full Restoration of Progressive-Disclosure Planning and Scaffolding

Early in the port, we attempted to simplify planning by letting Prometheus write freeform Markdown plans directly without structured skills or CLI scaffolding. We reversed this omission and ported OmO's progressive-disclosure planning skill (`templates/skills/ulw-plan/`), user gap ledger (Affected User, Ideal State, Gap Rows), adversarial debate lanes, and the deterministic scaffolder (`scripts/scaffold-plan.mjs`), because unconstrained freeform planning allows models to skip acceptance criteria and leave implementation ambiguities that block downstream workers.

## Status

Accepted (Reversed initial omission after evaluation)

## Considered Options

- **Freeform Markdown Planning**: Allow Prometheus to draft plans with no rigid template or scaffolding. Rejected because planners consistently omit non-functional requirements, fail to trace todos to user outcomes, and produce non-verifiable acceptance criteria.
- **Strict Monolithic Plan Prompt**: Embed the full 500-line planning methodology directly into `prometheus.md`. Rejected because loading extensive reference templates on every planner invocation exhausts context and confuses concise interview turns.
- **Progressive-Disclosure Planning Skill (Selected, Ported from OmO)**: Maintain a lean `SKILL.md` that progressively references `intent-clear.md`, `intent-unclear.md`, and `full-workflow.md`, paired with `scripts/scaffold-plan.mjs` for compaction-safe disk checkpoints.

## Consequences

- Plans under `.omo/plans/` follow a uniform, decision-complete structure with explicit Gap Rows and Phase Waves.
- Draft plans are checkpointed to disk before user approval, surviving compaction events without state loss.
