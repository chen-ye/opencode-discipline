import { describe, it, expect } from "bun:test";
import {
  tokenizeCommand,
  splitCommandSegments,
  evaluateCommandSegment,
  transformCommand,
  createBashGuard,
} from "../../src/guards/bash-guard.js";
import { GuardViolationError } from "../../src/types.js";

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

  it("splits on single & background separator while preserving && and redirects like 2>&1 / &>", () => {
    const bg = splitCommandSegments("sleep 1 & rm x");
    expect(bg.length).toBe(2);
    expect(bg[0].operator).toBe("&");
    expect(bg[1].segment.trim()).toBe("rm x");

    const fdRedirect = splitCommandSegments("cmd 2>&1");
    expect(fdRedirect.length).toBe(1);
    expect(fdRedirect[0].segment).toBe("cmd 2>&1");

    const combinedRedirect = splitCommandSegments("cmd &>/dev/null");
    expect(combinedRedirect.length).toBe(1);
    expect(combinedRedirect[0].segment).toBe("cmd &>/dev/null");

    const redirectThenBg = splitCommandSegments("cmd 2>&1 & rm x");
    expect(redirectThenBg.length).toBe(2);
    expect(redirectThenBg[0].segment.trim()).toBe("cmd 2>&1");
    expect(redirectThenBg[0].operator).toBe("&");
    expect(redirectThenBg[1].segment.trim()).toBe("rm x");

    const inputFdRedirect = splitCommandSegments("grep foo <&0");
    expect(inputFdRedirect.length).toBe(1);
    expect(inputFdRedirect[0].segment).toBe("grep foo <&0");

    const pipeAnd = splitCommandSegments("grep foo |& cat");
    expect(pipeAnd.length).toBe(2);
    expect(pipeAnd[0].segment.trim()).toBe("grep foo");
    expect(pipeAnd[0].operator).toBe("|&");
    expect(pipeAnd[1].segment.trim()).toBe("cat");
  });
});

describe("evaluateCommandSegment & transformCommand", () => {
  it("throws GuardViolationError on standalone rm", () => {
    expect(() => evaluateCommandSegment("rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("rm file.txt")).toThrow("Use 'trash-put' instead of 'rm'.");
    expect(() => transformCommand("echo hi && rm -rf dist")).toThrow(GuardViolationError);
    expect(() => transformCommand("sleep 1 & rm x")).toThrow(GuardViolationError);
  });

  it("throws GuardViolationError on rm with wrappers and flags that take arguments", () => {
    expect(() => evaluateCommandSegment("sudo rm -rf /tmp/foo")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("sudo -u root rm -rf /tmp/foo")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("sudo -Eu root rm -rf /tmp/foo")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("sudo -g grp -E rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("sudo -- rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env FOO=bar rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env - rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env -- rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env -u FOO rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env -iu FOO rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env -C /tmp rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env -S 'FOO=1' rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env -S 'rm -rf foo'")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env --split-string 'rm -rf foo'")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env --split-string='rm -rf foo'")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env -i -u FOO rm file.txt")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("command -p rm foo")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("command -- rm foo")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("time -p rm foo")).toThrow(GuardViolationError);
  });

  it("allows git rm and docker rm", () => {
    expect(transformCommand("git rm file.txt").modified).toBe(false);
    expect(transformCommand("docker rm -f my-container").modified).toBe(false);
  });

  it("throws GuardViolationError on standalone find", () => {
    expect(() => evaluateCommandSegment("find . -name '*.ts'")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("find . -name '*.ts'")).toThrow("Use 'fd' instead of 'find'.");
    expect(() => evaluateCommandSegment("sudo -u root find /tmp -name '*.log'")).toThrow(GuardViolationError);
    expect(() => evaluateCommandSegment("env -S 'find . -name foo'")).toThrow(GuardViolationError);
  });

  it("rewrites grep to ugrep without corrupting env vars or redirects", () => {
    const res = transformCommand("grep -rn pattern .");
    expect(res.modified).toBe(true);
    expect(res.command).toContain("ugrep -rn pattern .");

    const envColor = transformCommand("GREP_COLOR=1 grep foo bar.txt");
    expect(envColor.modified).toBe(true);
    expect(envColor.command).toBe("GREP_COLOR=1 ugrep foo bar.txt");

    const envValue = transformCommand("FOO=grep grep bar file.txt");
    expect(envValue.modified).toBe(true);
    expect(envValue.command).toBe("FOO=grep ugrep bar file.txt");

    const wrapped = transformCommand("env -u grep grep foo bar.txt");
    expect(wrapped.modified).toBe(true);
    expect(wrapped.command).toBe("env -u grep ugrep foo bar.txt");

    const fdIn = transformCommand("grep foo <&0");
    expect(fdIn.modified).toBe(true);
    expect(fdIn.command).toBe("ugrep foo <&0");

    const pipeAnd = transformCommand("grep foo |& cat");
    expect(pipeAnd.modified).toBe(true);
    expect(pipeAnd.command).toContain("ugrep foo");
    expect(pipeAnd.command).toContain("|&");
    expect(pipeAnd.command).toContain("cat");
  });

  it("does not rewrite or block command -v/-V lookups", () => {
    const res = transformCommand("command -v grep");
    expect(res.modified).toBe(false);
    expect(res.command).toBe("command -v grep");

    expect(() => transformCommand("command -v rm")).not.toThrow();
    expect(() => transformCommand("command -pV rm")).not.toThrow();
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
