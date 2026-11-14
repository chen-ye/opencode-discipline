# 2. Augmented Native `subagent` & OpenChamber `routing.json` Polymorphism

Instead of defining dozens of static subagent files for every permutation of model tier and skill or registering a duplicate `delegate_task` wrapper tool, we augment OpenCode v2's **native `subagent` tool** in-place (`src/tools/delegate-task.ts` and `src/index.ts`): `Subagent = Role [agent] × Category [OpenChamber routing.json Model/Variant + <Category_Context>] × ∑ Skills [Injected SKILL.md]`. Static `.agents/` definitions are reserved strictly for invariant cognitive roles (`orchestrator`, `planner`, `executor`, `thermos-reviewer`, `architect`, `explore`, `analyst`, `critic`, `librarian`, `designer`, `reviewer`).

## Status

Accepted (Updated for Pure OpenCode v2 & OpenChamber `routing.json`)

## Considered Options

- **Static Subagent Proliferation**: Create an `.agents/` file for every category and common domain. Rejected because it causes a combinatorial explosion of near-identical agent definitions and clutters the UI agent picker.
- **Separate Custom Wrapper Tool with Hardcoded Models**: Register a parallel delegation tool with hardcoded model IDs. Rejected because hardcoded model IDs go stale, override the user's configured OpenChamber models, and duplicate OpenCode v2's native `subagent` lifecycle.
- **Single-Seam Augmented Native `subagent` + OpenChamber `routing.json` (Selected)**: Non-destructively extend OpenCode v2's native `subagent` schema and description in `v2Ctx.tool.transform` (preserving upstream description/schema and inserting active categories from `<dataDir>/routing.json`: `trivial`, `research`, `implement`, `hard`, plus user custom categories) and enrich arguments at a single `v2Ctx.tool.hook("execute.before")` seam. *(Updated for OpenCode `v2.3.0+`: `subagent` runs unconditionally in the background upstream, so plugin-side `background` flipping and `wait_ms_before_async` promotion were removed.)*

## Consequences

- Native `subagent` calls dynamically resolve `providerID/modelID#variant` and default agents from OpenChamber's `routing.json` and `settings.json` (parsed at the boundary so `openchamber/auto` and disabled categories are unrepresentable in domain types).
- Subagent sessions stay clean, receiving `<Category_Context>`, requested `SKILL.md` blocks (resolved across workspace and global OpenCode/`.agents`/`.claude` skill directories in OpenCode v2 precedence order), and `[SUBAGENT CONTRACT]` (directing out-of-tree `append_note`, boundary rules, and reporting integrity) automatically.
