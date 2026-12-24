import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createWriteExistingFileGuard, type FileReadSnapshot } from "../../src/guards/write-guard.js";
import { GuardViolationError } from "../../src/types.js";

describe("writeExistingFileGuard", () => {
  let tmpDir: string;
  let readSet: Map<string, FileReadSnapshot>;
  let guard: ReturnType<typeof createWriteExistingFileGuard>;

  function simulateRead(filePath: string, sessionID?: string): void {
    guard.beforeToolExecute({ tool: "read", sessionID, args: { filePath } });
    guard.afterToolExecute({ tool: "read", sessionID, args: { filePath } });
  }

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "write-guard-test-"));
    readSet = new Map<string, FileReadSnapshot>();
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

    // 4. Executing the read tool only unlocks existingB after successful afterToolExecute
    guard.beforeToolExecute({
      tool: "read",
      args: { filePath: existingB },
    });
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath: existingB, content: "before read completes" },
      })
    ).toThrow(GuardViolationError);

    guard.afterToolExecute({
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
    simulateRead(filePath, "ses_A");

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

    simulateRead(filePath, "ses_B");
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_B",
        args: { filePath, content: "valid write by B" },
      })
    ).not.toThrow();

    // Sibling prefix directory (/tmp/.../allowed-other) must not match allowedPaths: [/tmp/.../allowed]
    const scopedGuard = createWriteExistingFileGuard(new Map<string, FileReadSnapshot>(), {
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

  it("forces re-read after external modification on the same session and refreshes snapshot on re-read", () => {
    const filePath = path.join(tmpDir, "watched.txt");
    fs.writeFileSync(filePath, "v1");

    // Session A reads the file
    simulateRead(filePath, "ses_A");

    // External writer modifies the file (change both size and mtime deterministically)
    fs.writeFileSync(filePath, "v2-externally-modified");
    const nextTime = new Date(Date.now() + 2000);
    fs.utimesSync(filePath, nextTime, nextTime);

    // Same session must re-read before modifying
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_A",
        args: { filePath, content: "stale overwrite" },
      })
    ).toThrow("File changed since your last Read");
    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        sessionID: "ses_A",
        args: { filePath, oldString: "v1", newString: "v3" },
      })
    ).toThrow(GuardViolationError);

    // Re-reading refreshes the snapshot so modification succeeds again
    simulateRead(filePath, "ses_A");
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_A",
        args: { filePath, content: "fresh overwrite" },
      })
    ).not.toThrow();
  });

  it("detects same-size external modification via mtimeMs change", () => {
    const filePath = path.join(tmpDir, "same-size.txt");
    fs.writeFileSync(filePath, "aaaa");

    simulateRead(filePath, "ses_A");

    fs.writeFileSync(filePath, "bbbb");
    const nextTime = new Date(Date.now() + 5000);
    fs.utimesSync(filePath, nextTime, nextTime);

    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        sessionID: "ses_A",
        args: { filePath, oldString: "aaaa", newString: "cccc" },
      })
    ).toThrow("File changed since your last Read");
  });

  it("updates snapshot on self-modification via write/edit while keeping other sessions isolated", () => {
    const filePath = path.join(tmpDir, "seq.txt");
    fs.writeFileSync(filePath, "step0");

    // Both sessions read initial version
    simulateRead(filePath, "ses_A");
    simulateRead(filePath, "ses_B");

    // Session A writes step1 and records updated snapshot via afterToolExecute
    guard.beforeToolExecute({ tool: "write", sessionID: "ses_A", args: { filePath, content: "step1-longer" } });
    fs.writeFileSync(filePath, "step1-longer");
    const t1 = new Date(Date.now() + 2000);
    fs.utimesSync(filePath, t1, t1);
    guard.afterToolExecute({ tool: "write", sessionID: "ses_A", args: { filePath } });

    // Session A's sequential edit succeeds without spurious stale error
    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        sessionID: "ses_A",
        args: { filePath, oldString: "step1", newString: "step2" },
      })
    ).not.toThrow();
    fs.writeFileSync(filePath, "step2-even-longer");
    const t2 = new Date(Date.now() + 4000);
    fs.utimesSync(filePath, t2, t2);
    guard.afterToolExecute({ tool: "edit", sessionID: "ses_A", args: { filePath } });

    // Session A can edit a third time immediately
    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        sessionID: "ses_A",
        args: { filePath, oldString: "step2", newString: "step3" },
      })
    ).not.toThrow();

    // Session B still holds the stale step0 snapshot -> blocked until it re-reads
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_B",
        args: { filePath, content: "overwrite by B" },
      })
    ).toThrow("File changed since your last Read");
  });

  it("ignores missing files when trackRead is called", () => {
    const missing = path.join(tmpDir, "does-not-exist.txt");
    expect(() => guard.trackRead(missing, "ses_A")).not.toThrow();
    expect(readSet.size).toBe(0);
  });

  it("does not record a snapshot or authorize writes when read fails with status error", () => {
    const secretPath = path.join(tmpDir, ".env");
    fs.writeFileSync(secretPath, "TOKEN=secret");

    guard.beforeToolExecute({
      tool: "read",
      sessionID: "ses_A",
      args: { filePath: secretPath },
    });
    guard.afterToolExecute({
      tool: "read",
      sessionID: "ses_A",
      status: "error",
      args: { filePath: secretPath },
    });

    expect(readSet.size).toBe(0);
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_A",
        args: { filePath: secretPath, content: "blind overwrite" },
      })
    ).toThrow(GuardViolationError);
    expect(() =>
      guard.beforeToolExecute({
        tool: "edit",
        sessionID: "ses_A",
        args: { filePath: secretPath, oldString: "TOKEN", newString: "OTHER" },
      })
    ).toThrow(GuardViolationError);
  });

  it("ignores EACCES and ELOOP during statFile so unreadable paths defer cleanly", () => {
    const loopPath = path.join(tmpDir, "loop.txt");
    fs.symlinkSync(loopPath, loopPath);

    expect(() => guard.trackRead(loopPath, "ses_A")).not.toThrow();
    expect(readSet.size).toBe(0);
    expect(() =>
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_A",
        args: { filePath: loopPath, content: "x" },
      })
    ).not.toThrow();

    const protectedPath = path.join(tmpDir, "protected.txt");
    const statSpy = spyOn(fs, "statSync").mockImplementation(() => {
      throw Object.assign(new Error("permission denied"), { code: "EACCES" });
    });
    try {
      expect(() => guard.trackRead(protectedPath, "ses_A")).not.toThrow();
      expect(readSet.size).toBe(0);
      expect(() =>
        guard.beforeToolExecute({
          tool: "write",
          sessionID: "ses_A",
          args: { filePath: protectedPath, content: "x" },
        })
      ).not.toThrow();
    } finally {
      statSpy.mockRestore();
    }
  });
});
