# 7. Bifurcation of OpenChamber Goal Mode Continuation and Executor Driver

We established a clean bifurcation between the mechanical continuation trigger (delegated to OpenChamber's native `session-goal` runtime) and the cognitive execution driver (`templates/.agents/executor.md`), because an automated continuation trigger only wakes the session up—if a high-temperature, creative lead orchestrator (`orchestrator`) wakes up, it tends to re-evaluate settled decisions, explore side quests, and drift from the plan.

## Status

Accepted (Unified with OpenChamber Goal Mode & Augmented Native `subagent`)

## Considered Options

- **Trigger-Only Automation**: Rely on auto-continuation prompting `orchestrator` whenever the session goes idle. Rejected because creative lead agents experience executive drift during long execution runs, frequently attempting to re-architect settled steps mid-flight.
- **Agent-Only Manual Prompting**: Rely on the user to nudge the agent after every step. Rejected because multi-step plans stall whenever an agent halts after a single wave.
- **Bifurcated Architecture (Selected)**:
  - **The Trigger** (OpenChamber `session-goal`): Server-managed Goal Mode with an independent out-of-band progress auditor and descendant subagent awareness.
  - **The Driver** (`templates/.agents/executor.md`): Low-temperature (`0.1`) primary persona bound to `openchamber_knowledge` plan `## Steps` checklists and `ready: true` DAG todos, rapid parallel fan-out via native `subagent` or `openchamber_workflow`, and a 2-strike `architect` circuit breaker.

## Consequences

- Multi-step plans execute end-to-end without stalling or requiring manual user nudges between steps.
- The execution driver remains strictly on-spec, ticking `- [x]` under `## Steps` and deferring architectural concerns to `architect` rather than improvising.
