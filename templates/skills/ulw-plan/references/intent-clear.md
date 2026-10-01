# ulw-plan — Intent Clear Workflow

Use this reference when the user's desired outcome and constraints are specific (e.g., "Add rate limiting to `/login`", "Refactor the database connection pool in `src/db/`").

---

## 1. Ground Before Inquiring

1. **Reconnaissance First**: Explore the relevant files before speaking. Never ask the user a question that `read`, `grep`, or `glob` can answer from the repository.
2. **Two Filters on Candidate Questions**:
   - Filter 1: *Can codebase evidence answer this?* → If yes, explore and cite the code; do not ask.
   - Filter 2: *Does the Ideal State or existing conventions settle this?* → If yes, adopt the convention and do not ask.
3. **Surviving Questions (Owner-Decisions)**:
   The ONLY questions that should reach the user are genuine owner decisions:
   - Irreversible or destructive choices.
   - External dependencies or API service vendor selection.
   - User-facing public API breaking changes or migrations.

---

## 2. The Approval Brief

Once exploration is complete and open owner-decisions are settled:
1. Record draft state in `.omo/drafts/<slug>.md`.
2. Present a single, concise brief to the user:
   - **Target Scope**: Exact files and components touched.
   - **Affected User & Gap Summary**: Key IS and GAP rows being resolved.
   - **Approach**: High-level execution strategy and wave breakdown.
   - **Key Invariants**: Testing strategy and safety constraints.
3. Wait for the user's explicit approval ("yes", "proceed", "looks good").
4. **Approval authorizes plan generation ONLY.** It is never authorization to begin implementation.
