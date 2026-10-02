# 7. Bifurcation of Boulder Continuation Trigger and Atlas Execution Driver

We initially treated the Boulder auto-continuation hook as a complete replacement for the `Atlas` agent persona. We reversed this and established a clean bifurcation between the mechanical continuation trigger (`src/continuation/boulder.ts`) and the cognitive execution driver (`templates/.agents/atlas.md`), because an automated trigger only wakes the session up—if a high-temperature, creative lead orchestrator (Sisyphus) wakes up, it tends to re-evaluate settled decisions, explore side quests, and drift from the plan.

## Status

Accepted (Reversed initial omission after evaluation)

## Considered Options

- **Hook-Only Automation**: Rely on `src/continuation/boulder.ts` auto-prompting Sisyphus whenever the session goes idle with pending todos. Rejected because creative lead agents experience executive drift during long execution runs, frequently attempting to re-architect settled steps mid-flight.
- **Agent-Only Manual Prompting**: Rely on the user or prompt instructions to remember to continue. Rejected because long multi-step plans stall whenever an agent halts after a single task.
- **Bifurcated Architecture (Selected, Ported from OmO)**:
  - **The Trigger** (`src/continuation/boulder.ts`): Single-flight event hook that monitors `session.idle` and post-compaction events, injecting continuation prompts while pending todos exist.
  - **The Driver** (`templates/.agents/atlas.md`): Low-temperature (`0.1`) primary persona bound to plan checklists, sequential task advancement, rapid fan-out via `delegate_task`, and strict avoidance of speculative redesigns.

## Consequences

- Multi-step plans execute end-to-end without stalling or requiring manual user nudges between steps.
- The execution driver remains strictly on-spec, deferring architectural concerns to `oracle` rather than improvising.
