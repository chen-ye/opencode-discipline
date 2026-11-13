import { describe, it, expect } from "bun:test";
import { createNotepadWriteGuard, isNotepadFilePath } from "../../src/guards/notepad-write-guard.js";
import { GuardViolationError } from "../../src/types.js";

describe("notepadWriteGuard (`src/guards/notepad-write-guard.ts`)", () => {
  it("correctly identifies .omo/notepads paths vs regular files", () => {
    expect(isNotepadFilePath(".omo/notepads/learnings.md")).toBe(true);
    expect(isNotepadFilePath("/workspace/project/.omo/notepads/decisions.md")).toBe(true);
    expect(isNotepadFilePath("src/guards/notepad-write-guard.ts")).toBe(false);
    expect(isNotepadFilePath(".openchamber/plans/feature.md")).toBe(false);
  });

  it("blocks Write tool calls targeting .omo/notepads/* while allowing Edit, Read, and non-notepad Write calls", () => {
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
        args: { path: "/home/user/repo/.omo/notepads/decisions.md", content: "decision" },
      })
    ).toThrow(/append-only/);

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

    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: ".openchamber/plans/my-plan.md", content: "# Plan" },
      })
    ).not.toThrow();

    // Disabled guard permits writes
    const disabledGuard = createNotepadWriteGuard({ enabled: false });
    expect(() =>
      disabledGuard.beforeToolExecute({
        tool: "write",
        args: { filePath: ".omo/notepads/learnings.md", content: "overwrite" },
      })
    ).not.toThrow();
  });
});
