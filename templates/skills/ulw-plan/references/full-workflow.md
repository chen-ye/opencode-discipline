# ulw-plan — Full Workflow & Deep Mechanics

This reference details the shared lifecycle mechanics, multi-agent adversarial planning lanes, and OpenChamber native plan template standards.

---

## 1. Dynamic Adversarial Planning Lanes

For architectural or complex multi-module planning, do not rely on single-prompt self-critique. Single models suffer from self-correction confirmation bias. Instead, use `subagent` (or offer `openchamber_workflow` for large multi-file audits) to dispatch independent, non-overlapping lanes:

1. **Pre-Plan Ambiguity Lane (`analyst`)**:
   - Probes for unstated assumptions, scope traps, and regression hazards, emitting `MUST` and `MUST NOT` directives.
2. **Collect Lane (`explore` / `librarian`)**:
   - Scans call sites, existing abstractions, test fixtures, and system boundaries.
   - Outputs raw discovered facts and codebase citations.
3. **Verify Lane (`explore` / `architect`)**:
   - Receives claims from the Collect lane and attempts to **falsify** them against actual source code and types.
   - Evaluates whether cited patterns are current or legacy.
4. **Design Lane (`planner`)**:
   - Takes only falsification-tested facts and constructs phased implementation waves (`principle-subtract-before-you-add` & `principle-foundational-thinking`).
   - Maps every step to an identified gap row in the User/Ideal-State ledger.
5. **Dual Adversarial Review (`analyst` + `critic`)**:
   - **`analyst` Lane**: Probes the drafted plan for unstated assumptions, scope traps, regression hazards, and missing edge cases.
   - **`critic` Lane**: Freshly reads the saved plan file from disk using `read`, verifies every cited file and line number exists on disk, runs `grep` completeness audits for removed/renamed symbols, and checks `## Steps` and QA commands.
   - *(Invoke `architect` additionally when deep concurrency, ordering, or crash-recovery invariants need verification.)*
6. **Synthesize & Show**:
   - Folds all review findings into the plan via `openchamber_knowledge` (`knowledge.save` with `kind: "plan"`) and opens it via `knowledge.show`.

---

## 2. The Affected User and Ideal State Ledger

Every plan must lead with user-observable outcomes:
1. **Who it touches**: The end-user, the API consumer, or the maintainer.
2. **Ideal State (IS-n)**: The frictionless state where nothing snags, degrades, or regresses.
3. **Gap Rows (GAP-n)**: Every concrete difference between today's reality and the ideal state.
4. **Traceability**: Every step must explicitly map to closing at least one GAP row.

---

## 3. The OpenChamber Plan Template & Step Grammar

Plans saved via `openchamber_knowledge` (`kind: "plan"`) or in `.openchamber/plans/<slug>.md` must follow this header structure so OpenChamber's `plan-progress.js` tracks completion from `## Steps`:

```markdown
# <Title>

## Steps
- [ ] 1. <Coarse Step 1 Title>
- [ ] 2. <Coarse Step 2 Title>

## TL;DR (For humans)
(What you'll get / Why this approach / What it will NOT do / Effort / Risk)

## Scope
### Affected User and Ideal State
### In Scope
### Out of Scope (Must NOT Have)

## Verification strategy
## Execution strategy
## Todos
## Final verification wave
## Commit strategy
## Success criteria
```

### Step Specification Contract
Every implementation step must follow column-zero grammar (`- [ ] N. <Actionable Title>`) and specify:
- `References`: Exact file paths and line numbers serving as implementation patterns.
- `Acceptance`: Strict, testable definition of done (`[WHERE] [HOW] to [WHY] - expect [RESULT]`).
- `Happy QA`: Command or invocation proving expected behavior.
- `Failure QA`: Command or invocation proving proper error handling.
- `Commit`: Atomic conventional commit message.
- `Recommended task executor category`: OpenChamber routing category (`trivial`, `research`, `implement`, `hard`, or custom category).

---

## 4. Final Verification Wave (F1–F4)

Every plan must terminate with a mandatory final verification wave that runs before declaration of completion:
- **F1 (Plan Compliance Audit)**: Proves every scoped file and deliverable exists on disk and removed legacy symbols are absent.
- **F2 (Static Analysis & Typecheck)**: Proves `bun run typecheck` and `bun run lint` exit 0 with zero errors.
- **F3 (Hermetic Black-Box E2E Tests)**: Proves full `bun test` suite passes against sandboxed environments with zero token cost.
- **F4 (Sandbox Isolation Proof)**: Proves zero mutation or pollution of host user directories (`~/.config/openchamber/routing.json`, etc.).
