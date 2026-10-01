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
    // File does not exist on disk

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

    // Before execute with read tool adds to readSet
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
});
