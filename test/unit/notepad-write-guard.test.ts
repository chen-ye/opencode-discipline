import { describe, it, expect } from "bun:test";
import { createNotepadWriteGuard, isNotepadFilePath } from "../../src/guards/notepad-write-guard";
import { GuardViolationError } from "../../src/types";

describe("notepadWriteGuard (`src/guards/notepad-write-guard.ts`)", () => {
  it("correctly identifies .omo/notepads and .sisyphus/notepads paths", () => {
    expect(isNotepadFilePath(".omo/notepads/learnings.md")).toBe(true);
    expect(isNotepadFilePath("/workspace/project/.omo/notepads/decisions.md")).toBe(true);
    expect(isNotepadFilePath(".sisyphus/notepads/issues.md")).toBe(true);
    expect(isNotepadFilePath("src/guards/notepad-write-guard.ts")).toBe(false);
    expect(isNotepadFilePath(".openchamber/plans/feature.md")).toBe(false);
  });

  it("blocks Write tool calls targeting .omo/notepads/* and .sisyphus/notepads/*", () => {
    const guard = createNotepadWriteGuard();

    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: ".omo/notepads/learnings.md", content: "new note" },
      })
    ).toThrow(GuardViolationError);

    expect(() =>
      guard.beforeToolExecute({
        tool: "Write",
        args: { path: "/home/user/repo/.sisyphus/notepads/decisions.md", content: "decision" },
      })
    ).toThrow(/append-only/);
  });

  it("allows Edit and Read tool calls targeting .omo/notepads/*", () => {
    const guard = createNotepadWriteGuard();

    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        args: {
          filePath: ".omo/notepads/learnings.md",
          oldString: "# Learnings\n",
          newString: "# Learnings\n- Discovered pattern X\n",
        },
      })
    ).not.toThrow();

    expect(() =>
      guard.beforeToolExecute({
        tool: "read",
        args: { filePath: ".omo/notepads/learnings.md" },
      })
    ).not.toThrow();
  });

  it("allows Write tool calls targeting non-notepad files", () => {
    const guard = createNotepadWriteGuard();

    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: ".openchamber/plans/my-plan.md", content: "# Plan" },
      })
    ).not.toThrow();

    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: "src/index.ts", content: "export {}" },
      })
    ).not.toThrow();
  });

  it("does not block when disabled via options", () => {
    const guard = createNotepadWriteGuard({ enabled: false });

    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: ".omo/notepads/learnings.md", content: "overwrite" },
      })
    ).not.toThrow();
  });
});
