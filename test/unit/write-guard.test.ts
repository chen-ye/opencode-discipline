import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createWriteExistingFileGuard } from "../../src/guards/write-guard";
import { GuardViolationError } from "../../src/types";

describe("writeExistingFileGuard", () => {
  let tmpDir: string;
  let readSet: Set<string>;
  let guard: ReturnType<typeof createWriteExistingFileGuard>;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "write-guard-test-"));
    readSet = new Set<string>();
    guard = createWriteExistingFileGuard(readSet);
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  it("throws GuardViolationError when modifying pre-existing file without reading it first", () => {
    const filePath = path.join(tmpDir, "existing.txt");
    fs.writeFileSync(filePath, "hello");

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath, content: "world" },
      });
    }).toThrow(GuardViolationError);

    expect(() => {
      guard.beforeToolExecute({
        tool: "edit",
        args: { filePath, edits: [] },
      });
    }).toThrow(GuardViolationError);
  });

  it("passes when modifying pre-existing file after reading it", () => {
    const filePath = path.join(tmpDir, "existing.txt");
    fs.writeFileSync(filePath, "hello");

    // Read tool executes or trackRead is called
    guard.trackRead(filePath);

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath, content: "world" },
      });
    }).not.toThrow();

    expect(() => {
      guard.beforeToolExecute({
        tool: "edit",
        args: { filePath, edits: [] },
      });
    }).not.toThrow();
  });

  it("passes without prior read when modifying a newly created non-existent file", () => {
    const filePath = path.join(tmpDir, "new-file.txt");

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath, content: "new content" },
      });
    }).not.toThrow();
  });

  it("tracks reads via read tool execution in beforeToolExecute", () => {
    const filePath = path.join(tmpDir, "existing.txt");
    fs.writeFileSync(filePath, "content");

    guard.beforeToolExecute({
      tool: "read",
      args: { filePath },
    });

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        args: { filePath, content: "updated" },
      });
    }).not.toThrow();
  });

  it("isolates readSet per sessionID so Session A reading a file does not allow Session B to overwrite it blindly", () => {
    const filePath = path.join(tmpDir, "shared.txt");
    fs.writeFileSync(filePath, "initial");

    // Session A reads the file
    guard.beforeToolExecute({
      tool: "read",
      sessionID: "ses_A",
      args: { filePath },
    });

    // Session A is allowed to write
    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_A",
        args: { filePath, content: "updated by A" },
      });
    }).not.toThrow();

    // Session B has NOT read the file -> must be blocked
    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_B",
        args: { filePath, content: "blind overwrite by B" },
      });
    }).toThrow(GuardViolationError);

    // Once Session B reads the file, Session B is allowed to write
    guard.beforeToolExecute({
      tool: "read",
      sessionID: "ses_B",
      args: { filePath },
    });

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        sessionID: "ses_B",
        args: { filePath, content: "valid write by B" },
      });
    }).not.toThrow();
  });
});
