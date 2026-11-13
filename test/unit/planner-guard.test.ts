import { describe, it, expect } from "bun:test";
import { createPlannerGuard } from "../../src/guards/planner-guard.js";
import { GuardViolationError } from "../../src/types.js";

describe("plannerGuard", () => {
  it("blocks Planner from writing or editing non-markdown files while allowing markdown plans and non-planner agents", () => {
    const guard = createPlannerGuard();

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        agent: "planner",
        args: { filePath: "src/index.ts", content: "test" },
      });
    }).toThrow("Safety Violation: Planner is strictly restricted to drafting markdown (*.md) plans");

    expect(() => {
      guard.beforeToolExecute({
        tool: "edit",
        agent: "Planner",
        args: { file_path: "src/index.ts", edits: [] },
      });
    }).toThrow(GuardViolationError);

    // Markdown files are allowed for Planner
    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        agent: "planner",
        args: { filePath: "plans/feature.md", content: "# Plan" },
      });
    }).not.toThrow();

    expect(() => {
      guard.beforeToolExecute({
        tool: "edit",
        agent: "planner",
        args: { path: "plans/feature.markdown", edits: [] },
      });
    }).not.toThrow();

    // Non-planner agents can edit code files
    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        agent: "orchestrator",
        args: { filePath: "src/index.ts", content: "export const x = 1;" },
      });
    }).not.toThrow();
  });
});
