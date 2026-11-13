import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  createNotepadTools,
  resolveCanonicalProjectRoot,
  resolveNotepadProjectDir,
} from "../../src/tools/notepad-tools.js";

describe("Out-of-Tree Notepad Tools (`src/tools/notepad-tools.ts`)", () => {
  let tmpDir: string;
  let workspaceDir: string;
  let dataDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "oc-notepad-tools-"));
    workspaceDir = path.join(tmpDir, "repo");
    dataDir = path.join(tmpDir, "openchamber-data");
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("stores notes out-of-tree under openchamberDataDir without creating files inside workspaceRoot", async () => {
    const tools = createNotepadTools({ workspaceRoot: workspaceDir, openchamberDataDir: dataDir });
    const appendTool = tools.tools.find((t) => t.name === "append_note")!;
    const readTool = tools.tools.find((t) => t.name === "read_notes")!;

    expect(tools.projectDir.startsWith(path.join(dataDir, "notepads"))).toBe(true);

    const res = (await appendTool.execute(
      {
        category: "learning",
        content: "SessionRunner reloads session.model before every step.\n## 2026-11-13T00:00:00Z nested heading inside body",
        plan_id: "auth wave 1",
      },
      { sessionID: "ses_1", agent: "explore" }
    )) as { content: string };

    expect(res.content).toContain("Appended learning note");
    expect(fs.existsSync(path.join(workspaceDir, ".omo"))).toBe(false);

    // Round-trips plan_id containing spaces and keeps nested ## ISO headings inside the single entry
    const filtered = (await readTool.execute({ plan_id: "auth wave 1" })) as { content: string };
    expect(filtered.content).toContain("agent:explore | session:ses_1 | plan:auth wave 1");
    expect(filtered.content).toContain("## 2026-11-13T00:00:00Z nested heading inside body");
    const entries = await tools.readEntries({ planId: "auth wave 1" });
    expect(entries).toHaveLength(1);
  });

  it("serializes concurrent parallel append_note calls without losing entries and filters by category/plan_id/limit", async () => {
    const tools = createNotepadTools({ workspaceRoot: workspaceDir, openchamberDataDir: dataDir });
    const appendTool = tools.tools.find((t) => t.name === "append_note")!;
    const readTool = tools.tools.find((t) => t.name === "read_notes")!;

    await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        appendTool.execute(
          {
            category: idx % 2 === 0 ? "learning" : "decision",
            content: `Concurrent entry #${idx}`,
            plan_id: idx < 6 ? "plan-a" : "plan-b",
          },
          { sessionID: `ses_${idx}`, agent: "explore" }
        )
      )
    );

    const planAOnly = (await readTool.execute({ plan_id: "plan-a", limit: 20 })) as { content: string };
    for (let i = 0; i < 6; i++) {
      expect(planAOnly.content).toContain(`Concurrent entry #${i}`);
    }
    expect(planAOnly.content).not.toContain("Concurrent entry #6");

    const decisionsLimit2 = (await readTool.execute({ category: "decision", limit: 2 })) as { content: string };
    expect(decisionsLimit2.content).toContain("Concurrent entry #9");
    expect(decisionsLimit2.content).toContain("Concurrent entry #11");
    expect(decisionsLimit2.content).not.toContain("Concurrent entry #1\n");
  });

  it("shares the same out-of-tree notepad directory across git worktrees and subdirectories and generates compaction summary", async () => {
    execSync("git init -b main", { cwd: workspaceDir, stdio: "ignore" });
    execSync("git config user.email test@example.com", { cwd: workspaceDir, stdio: "ignore" });
    execSync("git config user.name Test", { cwd: workspaceDir, stdio: "ignore" });
    fs.writeFileSync(path.join(workspaceDir, "README.md"), "# Repo\n", "utf8");
    execSync("git add . && git commit -m init", { cwd: workspaceDir, stdio: "ignore" });

    const worktreeDir = path.join(tmpDir, "repo-wt");
    execSync(`git worktree add -b feat/wt "${worktreeDir}"`, { cwd: workspaceDir, stdio: "ignore" });
    const worktreeSubdir = path.join(worktreeDir, "packages", "web");
    fs.mkdirSync(worktreeSubdir, { recursive: true });

    expect(resolveCanonicalProjectRoot(worktreeDir)).toBe(resolveCanonicalProjectRoot(workspaceDir));
    expect(resolveCanonicalProjectRoot(worktreeSubdir)).toBe(resolveCanonicalProjectRoot(workspaceDir));
    expect(resolveNotepadProjectDir(worktreeSubdir, dataDir)).toBe(
      resolveNotepadProjectDir(workspaceDir, dataDir)
    );

    const wtTools = createNotepadTools({ workspaceRoot: worktreeSubdir, openchamberDataDir: dataDir });
    const mainTools = createNotepadTools({ workspaceRoot: workspaceDir, openchamberDataDir: dataDir });
    await wtTools.appendEntry({ category: "issue", content: "Flaky port cleanup in CI" });

    const summary = await mainTools.getCompactionSummary();
    expect(summary).toContain("[ACTIVE PROJECT NOTES");
    expect(summary).toContain("[issue] Flaky port cleanup in CI");
  });

  it("respects enabled: false internally and validates invalid categories/content cleanly", async () => {
    const disabled = createNotepadTools({
      workspaceRoot: workspaceDir,
      openchamberDataDir: dataDir,
      enabled: false,
    });
    expect(disabled.tools).toEqual([]);
    const noopRes = await disabled.appendEntry({ category: "learning", content: "ignored" });
    expect(noopRes.filePath).toBe("");
    expect(await disabled.readEntries()).toEqual([]);
    expect(await disabled.getCompactionSummary()).toBeUndefined();

    const tools = createNotepadTools({ workspaceRoot: workspaceDir, openchamberDataDir: dataDir });
    const appendTool = tools.tools.find((t) => t.name === "append_note")!;
    const readTool = tools.tools.find((t) => t.name === "read_notes")!;

    const badCat = (await appendTool.execute({ category: "invalid", content: "hi" })) as { content: string };
    expect(badCat.content).toContain("Error: category must be");

    const emptyBody = (await appendTool.execute({ category: "learning", content: "   " })) as { content: string };
    expect(emptyBody.content).toContain("Error: content must be a non-empty string");

    const hugeBody = (await appendTool.execute({
      category: "learning",
      content: "a".repeat(8001),
    })) as { content: string };
    expect(hugeBody.content).toContain("exceeds 8000 characters");

    const badReadCat = (await readTool.execute({ category: "bogus" })) as { content: string };
    expect(badReadCat.content).toContain("Error: category must be");
  });
});
