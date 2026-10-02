import { describe, it, expect } from "bun:test";
import {
  tokenizeCommand,
  splitCommandSegments,
  evaluateCommandSegment,
  transformCommand,
  createBashGuard,
} from "../../src/guards/bash-guard.js";

describe("tokenizeCommand", () => {
  it("splits simple command tokens", () => {
    expect(tokenizeCommand("rm -rf foo")).toEqual(["rm", "-rf", "foo"]);
  });

  it("handles double-quoted strings with spaces", () => {
    expect(tokenizeCommand('grep "hello world" file.txt')).toEqual([
      "grep",
      "hello world",
      "file.txt",
    ]);
  });

  it("handles single-quoted strings", () => {
    expect(tokenizeCommand("grep 'foo bar' file.txt")).toEqual([
      "grep",
      "foo bar",
      "file.txt",
    ]);
  });
});

describe("splitCommandSegments", () => {
  it("splits on semicolons, pipes, and && / ||", () => {
    const parts = splitCommandSegments("echo hi && rm -rf foo; grep bar file | cat");
    expect(parts.length).toBe(4);
    expect(parts[0].operator).toBe("&&");
    expect(parts[1].operator).toBe(";");
    expect(parts[2].operator).toBe("|");
    expect(parts[3].operator).toBe("");
  });
});

describe("evaluateCommandSegment & transformCommand", () => {
  it("throws on standalone rm", () => {
    expect(() => evaluateCommandSegment("rm file.txt")).toThrow("Use 'trash-put' instead of 'rm'.");
    expect(() => transformCommand("echo hi && rm -rf dist")).toThrow("Use 'trash-put' instead of 'rm'.");
  });

  it("throws on rm with wrappers like sudo and env", () => {
    expect(() => evaluateCommandSegment("sudo rm -rf /tmp/foo")).toThrow("Use 'trash-put' instead of 'rm'.");
    expect(() => evaluateCommandSegment("env FOO=bar rm file.txt")).toThrow("Use 'trash-put' instead of 'rm'.");
  });

  it("allows git rm and docker rm", () => {
    expect(transformCommand("git rm file.txt").modified).toBe(false);
    expect(transformCommand("docker rm -f my-container").modified).toBe(false);
  });

  it("throws on standalone find", () => {
    expect(() => evaluateCommandSegment("find . -name '*.ts'")).toThrow("Use 'fd' instead of 'find'.");
  });

  it("rewrites grep to ugrep", () => {
    const res = transformCommand("grep -rn pattern .");
    expect(res.modified).toBe(true);
    expect(res.command).toContain("ugrep -rn pattern .");
  });

  it("rewrites egrep to ugrep -E and fgrep to ugrep -F", () => {
    const res1 = transformCommand("egrep 'pattern' file");
    expect(res1.command).toContain("ugrep -E 'pattern' file");

    const res2 = transformCommand("fgrep 'fixed' file");
    expect(res2.command).toContain("ugrep -F 'fixed' file");
  });

  it("does not rewrite git grep", () => {
    const res = transformCommand("git grep pattern");
    expect(res.modified).toBe(false);
    expect(res.command).toBe("git grep pattern");
  });
});

describe("createBashGuard", () => {
  it("intercepts bash tool calls and rewrites command", () => {
    const guard = createBashGuard();
    const ctx = {
      tool: "bash",
      args: { command: "grep foo bar.txt" },
    };
    guard.beforeToolExecute(ctx);
    expect(ctx.args.command).toBe("ugrep foo bar.txt");
  });

  it("intercepts shell tool calls and throws on rm", () => {
    const guard = createBashGuard();
    const ctx = {
      tool: "shell",
      args: { command: "rm -rf build" },
    };
    expect(() => guard.beforeToolExecute(ctx)).toThrow("Use 'trash-put' instead of 'rm'.");
  });

  it("ignores non-shell tools like read or native grep", () => {
    const guard = createBashGuard();
    const ctx = {
      tool: "grep",
      args: { command: "rm -rf foo" },
    };
    guard.beforeToolExecute(ctx);
    // Should not throw because tool is not bash/shell
    expect(ctx.args.command).toBe("rm -rf foo");
  });
});
