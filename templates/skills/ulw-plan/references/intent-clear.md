# ulw-plan — Intent Clear Workflow

Use this reference when the user's desired outcome and constraints are specific (e.g., "Add rate limiting to `/login`", "Refactor the database connection pool in `src/db/`").

---

## 1. Ground Before Inquiring

1. **Reconnaissance First**: Explore the relevant files before speaking. Never ask the user a question that `read`, `grep`, or `glob` can answer from the repository.
2. **Two Filters on Candidate Questions**:
   - Filter 1: *Can codebase evidence answer this?* → If yes, explore and cite the code; do not ask.
   - Filter 2: *Does the Ideal State or existing conventions settle this?* → If yes, adopt the convention and do not ask.
3. **Surviving Questions (Owner-Decisions)**:
   The ONLY questions that should reach the user are genuine owner decisions (irreversible choices, external vendor selection, or public API breaking changes). Ask them concisely using OpenCode's native `question` tool.

---

## 2. Plan Creation & Review

Once exploration is complete and open owner-decisions are settled:
1. Draft the complete plan (starting with `# <Title>` and `## Steps`) and save it via `openchamber_knowledge` (`knowledge.save` with `kind: "plan"`) or in `.openchamber/plans/<slug>.md`.
2. Run a dual adversarial review (`analyst` for assumption/edge-case probing + `critic` for ground-truth disk references) and fold any findings into the saved plan.
3. Call `openchamber_knowledge` (`knowledge.show`) and present a concise summary of the `IS-n`/`GAP-n` ledger, wave breakdown, and verification strategy, waiting for the user's explicit go-ahead before any implementation begins.
