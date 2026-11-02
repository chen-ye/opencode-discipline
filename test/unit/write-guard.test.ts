import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createWriteExistingFileGuard } from "../../src/guards/write-guard.js";
import { GuardViolationError } from "../../src/types.js";

describe("writeExistingFileGuard", () => {
  let tmpDir: string;
  let readSet: Set<string>;
  let guard: ReturnType<typeof createWriteExistingFileGuard>;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "write-guard-test-"));
    readSet = new Set<string>();
    guard = createWriteExistingFileGuard(readSet, { workspaceRoot: tmpDir });
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  it("blocks modifying pre-existing files until read via trackRead or read tool, while allowing new non-existent files", () => {
    const existingA = path.join(tmpDir, "existing-a.txt");
    const existingB = path.join(tmpDir, "existing-b.txt");
    const newFile = path.join(tmpDir, "new-file.txt");
    fs.writeFileSync(existingA, "hello");
    fs.writeFileSync(existingB, "world");

    // 1. Pre-existing unread files are blocked for both write and edit
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: existingA, content: "world" },
      })
    ).toThrow(GuardViolationError);

    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        args: { filePath: existingB, edits: [] },
      })
    ).toThrow(GuardViolationError);

    // 2. Non-existent file is allowed while guard is proven active above
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: newFile, content: "new content" },
      })
    ).not.toThrow();

    // 3. Reading existingA via trackRead unlocks write & edit on existingA while existingB remains blocked
    guard.trackRead(existingA);
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: existingA, content: "updated" },
      })
    ).not.toThrow();
    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        args: { filePath: existingA, edits: [] },
      })
    ).not.toThrow();
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: existingB, content: "still unread" },
      })
    ).toThrow(GuardViolationError);

    // 4. Executing the read tool in beforeToolExecute unlocks existingB
    guard.beforeToolExecute({
      tool: "read",
      args: { filePath: existingB },
    });
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: existingB, content: "now read" },
      })
    ).not.toThrow();
  });

  it("isolates readSet per sessionID and enforces path-segment boundaries on allowedPaths/blockedPaths", () => {
    const filePath = path.join(tmpDir, "shared.txt");
    fs.writeFileSync(filePath, "initial");

    // Session A reads the file
    guard.beforeToolExecute({
      tool: "read",
      sessionID: "ses_A",
      args: { filePath },
    });

    // Session A is allowed to write, while Session B is blocked until it reads the file
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_A",
        args: { filePath, content: "updated by A" },
      })
    ).not.toThrow();

    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_B",
        args: { filePath, content: "blind overwrite by B" },
      })
    ).toThrow(GuardViolationError);

    guard.beforeToolExecute({
      tool: "read",
      sessionID: "ses_B",
      args: { filePath },
    });
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_B",
        args: { filePath, content: "valid write by B" },
      })
    ).not.toThrow();

    // Sibling prefix directory (/tmp/.../allowed-other) must not match allowedPaths: [/tmp/.../allowed]
    const scopedGuard = createWriteExistingFileGuard(new Set(), {
      workspaceRoot: tmpDir,
      allowedPaths: [path.join(tmpDir, "allowed")],
    });
    expect(() =>
      scopedGuard.beforeToolExecute({
        tool: "write",
        args: { filePath: path.join(tmpDir, "allowed-other", "file.txt"), content: "x" },
      })
    ).toThrow(GuardViolationError);
    expect(() =>
      scopedGuard.beforeToolExecute({
        tool: "write",
        args: { filePath: path.join(tmpDir, "allowed", "file.txt"), content: "x" },
      })
    ).not.toThrow();
  });

  it("records newly written files in afterToolExecute so subsequent edits in the same session succeed while other sessions must still read first", () => {
    const planPath = path.join(tmpDir, "plan.md");

    // Session A creates a brand-new file via write
    guard.beforeToolExecute({
      tool: "write",
      sessionID: "ses_A",
      args: { path: planPath, content: "# Plan\n## Steps\n- [ ] 1. Step one\n" },
    });
    fs.writeFileSync(planPath, "# Plan\n## Steps\n- [ ] 1. Step one\n", "utf8");
    guard.afterToolExecute({
      tool: "write",
      sessionID: "ses_A",
      args: { path: planPath },
    });

    // Session A can immediately edit the file it just created to tick a step
    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        sessionID: "ses_A",
        args: { file_path: planPath, oldString: "- [ ] 1.", newString: "- [x] 1." },
      })
    ).not.toThrow();

    // Session B did not create or read the file -> blocked
    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        sessionID: "ses_B",
        args: { file_path: planPath, oldString: "- [ ] 1.", newString: "- [x] 1." },
      })
    ).toThrow(GuardViolationError);
  });
});
