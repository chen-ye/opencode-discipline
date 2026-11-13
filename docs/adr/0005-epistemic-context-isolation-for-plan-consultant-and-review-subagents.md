# 5. Epistemic Context Isolation for Plan Analyst and Critic Subagents

We initially attempted to collapse pre-planning ambiguity consultation (`analyst`) and adversarial plan review (`critic`) into inline skill instructions inside the planner's own session. We reversed this and established dedicated subagent definitions (`templates/.agents/analyst.md` and `templates/.agents/critic.md`) with clean context windows and strict read-only tool permissions (`write: deny`, `edit: deny`), because an author agent cannot objectively audit its own plan due to context contamination and confirmation bias.

## Status

Accepted

## Considered Options

- **Inline Self-Review via Skill**: Have `planner` or `orchestrator` review its own draft plan. Rejected because an agent reading its own internal reasoning traces rationalizes ambiguities and fails to spot missing assumptions.
- **Combined Auditor Agent**: Create a single review agent that does both pre-planning and post-planning critique. Rejected because pre-planning requires divergent probing and unstated-requirement discovery, whereas post-planning audit requires skeptical, grounded verification of disk references and blocker checks.
- **Dedicated Epistemically Isolated Subagents (Selected)**:
  - `analyst`: Invoked before drafting to surface scope boundaries and produce binding `MUST` / `MUST NOT` directives.
  - `critic`: Invoked after drafting to execute a fresh re-read from disk, verify cited files and lines on disk, and emit an objective `APPROVE` or `REVISE` verdict.

## Consequences

- Planners receive clean, external adversarial critique before plans are locked in.
- Plan verification is anchored in physical disk truth (`read`, `grep`) rather than LLM memory.
