# ulw-plan — Full Workflow & Deep Mechanics

This reference details the shared lifecycle mechanics, multi-agent adversarial planning lanes, and plan template standards.

---

## 1. Dynamic Adversarial Planning Lanes

For architectural or complex multi-module planning, do not rely on single-prompt self-critique. Single models suffer from self-correction confirmation bias. Instead, use `delegate_task` to dispatch independent, non-overlapping lanes:

1. **Collect Lane (`explore`)**:
   - Scans call sites, existing abstractions, test fixtures, and system boundaries.
   - Outputs raw discovered facts and codebase citations.
2. **Verify Lane (`explore` / `oracle`)**:
   - Receives claims from the Collect lane and attempts to **falsify** them against actual source code and types.
   - Evaluates whether cited patterns are current or legacy.
3. **Design Lane (`prometheus`)**:
   - Takes only falsification-tested facts and constructs phased implementation waves.
   - Maps every task to an identified gap row in the User/Ideal-State ledger.
4. **Adversarial Review Lane (`oracle`)**:
   - Specifically probes for:
     - Stale state or generated payload mismatches.
     - Dirty worktree collisions with uncommitted files.
     - Tautological tests that pass without executing logic.
     - Unhandled failure and crash recovery states.
5. **Synthesize**:
   - Compiles the verified facts, wave structures, and critique resolutions into `.omo/plans/<slug>.md`.

---

## 2. The Affected User and Ideal State Ledger

Every plan must lead with user-observable outcomes:
1. **Who it touches**: The end-user, the API consumer, or the maintainer.
2. **Ideal State (IS-n)**: The frictionless state where nothing snags, degrades, or regresses.
3. **Gap Rows (GAP-n)**: Every concrete difference between today's reality and the ideal state.
4. **Traceability**: Every todo item in `## Todos` must explicitly map to closing at least one GAP row.

---

## 3. The Plan Template & Task Grammar

Plans must follow this exact header sequence:
```markdown
# <slug> - Work Plan

## TL;DR (For humans)
(What you'll get / Why this approach / What it will NOT do / Effort / Risk / Decisions)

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

### Checkbox Task Contract
Every task item must strictly follow column-zero grammar:
- Implementation task: `- [ ] N. <Actionable Title>`
- Final verification task: `- [ ] F<number>. <Title>`

Each implementation task must contain:
- `References`: Exact file paths serving as implementation patterns.
- `Acceptance`: Strict, testable definition of done.
- `Happy QA`: Command or invocation proving expected behavior.
- `Failure QA`: Command or invocation proving proper error handling.
- `Commit`: Atomic conventional commit message.
- `Recommended task executor category`: Model tier (`quick`, `deep`, `ultrabrain`, `visual`).

---

## 4. Final Verification Wave (F1–F4)

Every plan must terminate with a mandatory final verification wave that runs in parallel before declaration of completion:
- **F1 (Plan Compliance Audit)**: Proves every scoped file and task deliverable exists on disk.
- **F2 (Static Analysis & Typecheck)**: Proves `bun run typecheck` and `bun run lint` exit 0 with zero warnings.
- **F3 (Hermetic Black-Box E2E Tests)**: Proves full test suite passes against sandboxed environments with zero token cost.
- **F4 (Sandbox Isolation Proof)**: Proves zero mutation or pollution of host user directories.
