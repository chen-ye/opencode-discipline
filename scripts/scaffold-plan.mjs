#!/usr/bin/env node
/**
 * scaffold-plan.mjs
 * Deterministic plan scaffolding and validation for opencode-discipline.
 * 
 * Usage:
 *   node scripts/scaffold-plan.mjs <slug> [--clear|--unclear] [--draft-only] [--review-required]
 */

import * as fs from "node:fs";
import * as path from "node:path";

const args = process.argv.slice(2);
if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
  console.log(`Usage: node scripts/scaffold-plan.mjs <slug> [--clear|--unclear] [--draft-only] [--review-required]`);
  process.exit(0);
}

const slug = args[0].replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
const isDraftOnly = args.includes("--draft-only");
const isClear = args.includes("--clear");
const isReviewRequired = args.includes("--review-required") || (!isClear && !isDraftOnly);

const workspaceRoot = process.cwd();
const draftsDir = path.join(workspaceRoot, ".omo", "drafts");
const plansDir = path.join(workspaceRoot, ".omo", "plans");

fs.mkdirSync(draftsDir, { recursive: true });
fs.mkdirSync(plansDir, { recursive: true });

const draftPath = path.join(draftsDir, `${slug}.md`);
const planPath = path.join(plansDir, `${slug}.md`);

const draftContent = `# Draft: ${slug}

- **Slug**: ${slug}
- **Intent**: ${isClear ? "clear" : "unclear"}
- **Review Required**: ${isReviewRequired}
- **Status**: awaiting-approval
- **Plan Path**: .omo/plans/${slug}.md
- **Created At**: ${new Date().toISOString()}

## Affected User and Ideal State Ledger

| Affected User | Current Experience | Ideal State (IS-n) | Gap (GAP-n) |
|---|---|---|---|
| Developer / Consumer | Current state description | Ideal frictionless state | Exact gap to close |

## Discovered Invariants & Context
- Target scope: TBD
- Key constraints: TBD
`;

if (!fs.existsSync(draftPath)) {
  fs.writeFileSync(draftPath, draftContent, "utf8");
  console.log(`[scaffold-plan] Created draft at: .omo/drafts/${slug}.md`);
} else {
  console.log(`[scaffold-plan] Draft already exists at: .omo/drafts/${slug}.md`);
}

if (!isDraftOnly) {
  const planTemplate = `# ${slug} - Work Plan

## TL;DR (For humans)
- **What you'll get**: 
- **Why this approach**: 
- **What it will NOT do**: 
- **Effort**: Medium
- **Risk**: Low
- **Decisions**: 

## Scope
### Affected User and Ideal State
- **Primary User**: Developer / End-user
- **IS-1**: 
- **GAP-1**: 

### In Scope
1. 

### Out of Scope (Must NOT Have)
- 

## Verification strategy
- **Automated Tests**: Unit and integration test suites via \`bun test\`.
- **Static Analysis**: Typecheck clean (\`bun run typecheck\`) and lint clean (\`bun run lint\`).
- **Sandbox Isolation**: Verified clean execution without host state mutation.

## Execution strategy
Structured phased execution waves:
- **Wave 1**: Foundations & Schemas
- **Wave 2**: Core Implementation
- **Wave 3**: Hermetic Black-Box E2E Tests
- **Wave 4**: Documentation & Starter Templates
- **Final Verification Wave**: Independent multi-angle audit

---

## Todos

### Wave 1: Foundations & Schemas

- [ ] 1. Define schemas and domain models
  - References: 
  - Acceptance: 
  - Happy QA: 
  - Failure QA: 
  - Commit: \`feat: define core domain schemas\`
  - Recommended task executor category: quick

---

## Final verification wave

- [ ] F1. Plan compliance and completeness audit
  - Verify every file specified in Scope and Todos exists.
  - Evidence: Output written to \`.omo/evidence/${slug}/f1-compliance.txt\`.

- [ ] F2. Static analysis and typecheck verification
  - Verify \`bun run typecheck\` and \`bun run lint\` succeed with zero errors.
  - Evidence: Output written to \`.omo/evidence/${slug}/f2-static-analysis.txt\`.

- [ ] F3. Hermetic black-box E2E test verification
  - Verify \`bun test\` runs all unit and black-box E2E tests with 100% pass rate.
  - Evidence: Output written to \`.omo/evidence/${slug}/f3-blackbox-e2e.txt\`.

- [ ] F4. OpenChamber compatibility and clean sandbox isolation proof
  - Verify plugin loads cleanly with zero host user directory mutations.
  - Evidence: Output written to \`.omo/evidence/${slug}/f4-isolation-proof.txt\`.

---

## Commit strategy
All commits must be atomic and follow conventional commit syntax (\`feat:\`, \`chore:\`, \`test:\`, \`docs:\`).

---

## Success criteria
1. All planned todos completed and verified.
2. 100% green test passes across unit and E2E suites.
3. Zero unresolved static analysis or type errors.
`;

  if (!fs.existsSync(planPath)) {
    fs.writeFileSync(planPath, planTemplate, "utf8");
    console.log(`[scaffold-plan] Created plan at: .omo/plans/${slug}.md`);
  } else {
    console.log(`[scaffold-plan] Plan already exists at: .omo/plans/${slug}.md`);
  }
}
