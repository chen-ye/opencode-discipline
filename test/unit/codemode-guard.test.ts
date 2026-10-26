import { describe, it, expect } from "bun:test";
import { createCodeModeGuard, inspectCodeModeFetch } from "../../src/guards/codemode-guard.js";
import { GuardViolationError } from "../../src/types.js";
import { setup, server } from "../../src/index.js";

describe("Code Mode Fetch Guard (`src/guards/codemode-guard.ts`)", () => {
  it("allows Code Mode scripts that do not call fetch()", () => {
    const guard = createCodeModeGuard();
    expect(() =>
      guard.beforeToolExecute({
        tool: "execute",
        args: {
          code: `const models = await tools.opencode.models({ provider: "google" }); return models.total;`,
        },
      })
    ).not.toThrow();
  });

  it("allows single-argument read-only fetch(url) calls", () => {
    const guard = createCodeModeGuard();
    expect(() =>
      guard.beforeToolExecute({
        tool: "execute",
        args: {
          code: `
            const res = await fetch("http://127.0.0.1:4096/api/agent");
            return await res.json();
          `,
        },
      })
    ).not.toThrow();
  });

  it("allows fetch(url, options) with custom headers and explicit GET or HEAD method", () => {
    const guard = createCodeModeGuard();
    expect(() =>
      guard.beforeToolExecute({
        tool: "execute",
        args: {
          code: `
            const auth = "dXNlcjpwYXNz";
            const res = await fetch(\`http://127.0.0.1:49374/api/plugin?directory=/tmp\`, {
              method: "GET",
              headers: {
                Authorization: \`Basic \${auth}\`,
                "X-Custom-Method": "POST",
              },
            });
            const headRes = await fetch("https://api.github.com/repos/foo/bar", {
              method: 'head',
            });
            return { status: res.status, headOk: headRes.ok };
          `,
        },
      })
    ).not.toThrow();
  });

  it("ignores 'fetch' inside comments, string literals, and custom member methods", () => {
    const guard = createCodeModeGuard();
    expect(() =>
      guard.beforeToolExecute({
        tool: "execute",
        args: {
          code: `
            // fetch("http://localhost/api", { method: "POST" })
            /* fetch("http://localhost/api", { method: "DELETE" }) */
            const msg = 'fetch("http://localhost/api", { method: "POST" })';
            const customClient = { fetch: (u, o) => ({ u, o }) };
            customClient.fetch("http://localhost/api", { method: "POST" });
            return msg;
          `,
        },
      })
    ).not.toThrow();
  });

  it("blocks POST, PUT, PATCH, and DELETE methods in Code Mode fetch()", () => {
    const guard = createCodeModeGuard();
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "post", "delete"]) {
      expect(() =>
        guard.beforeToolExecute({
          tool: "execute",
          args: {
            code: `await fetch("http://localhost:4097/session", { method: "${method}" });`,
          },
        })
      ).toThrow(GuardViolationError);
    }
  });

  it("blocks fetch() calls that include a request body even if method is omitted or GET", () => {
    const guard = createCodeModeGuard();
    expect(() =>
      guard.beforeToolExecute({
        tool: "execute",
        args: {
          code: `
            await fetch("http://localhost:4097/session", {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ title: "unreviewed" }),
            });
          `,
        },
      })
    ).toThrow(GuardViolationError);
  });

  it("blocks dynamic method variables, shorthand properties, spread options, and option variables", () => {
    const guard = createCodeModeGuard();

    // Dynamic method variable
    expect(() =>
      guard.beforeToolExecute({
        tool: "execute",
        args: {
          code: `const m = "POST"; await fetch("http://localhost:4097/session", { method: m });`,
        },
      })
    ).toThrow(GuardViolationError);

    // Shorthand { method } or { body }
    expect(() =>
      guard.beforeToolExecute({
        tool: "execute",
        args: {
          code: `const method = "POST"; await fetch("http://localhost:4097/session", { method });`,
        },
      })
    ).toThrow(GuardViolationError);

    // Non-inline options variable
    expect(() =>
      guard.beforeToolExecute({
        tool: "execute",
        args: {
          code: `const opts = { method: "POST" }; await fetch("http://localhost:4097/session", opts);`,
        },
      })
    ).toThrow(GuardViolationError);

    // Object spread in options
    expect(() =>
      guard.beforeToolExecute({
        tool: "execute",
        args: {
          code: `const opts = { method: "POST" }; await fetch("http://localhost:4097/session", { ...opts });`,
        },
      })
    ).toThrow(GuardViolationError);

    // Aliasing fetch
    expect(() =>
      guard.beforeToolExecute({
        tool: "execute",
        args: {
          code: `const fn = fetch; await fn("http://localhost:4097/session", { method: "POST" });`,
        },
      })
    ).toThrow(GuardViolationError);
  });

  it("detects mutating fetch() calls nested inside template literal interpolations", () => {
    const res = inspectCodeModeFetch(
      "const out = `status: ${(await fetch('http://localhost:4097/session', { method: 'DELETE' })).status}`;"
    );
    expect(res.ok).toBe(false);
  });

  it("integrates into OpenCode v2 setup execute.before and v1 server tool.execute.before hooks", async () => {
    let beforeHook: ((event: { tool: string; sessionID: string; input: Record<string, unknown> }) => Promise<void>) | undefined;
    await setup({
      tool: {
        hook: async (name, fn) => {
          if (name === "execute.before") {
            beforeHook = fn as typeof beforeHook;
          }
        },
      },
    });

    expect(beforeHook).toBeDefined();
    await expect(
      beforeHook!({
        tool: "execute",
        sessionID: "ses_1",
        input: {
          code: `await fetch("http://localhost:4097/session", { method: "POST", body: "{}" });`,
        },
      })
    ).rejects.toThrow(GuardViolationError);

    const v1Hooks = await server({ directory: process.cwd() } as never);
    await expect(
      v1Hooks["tool.execute.before"]!(
        { tool: "execute", sessionID: "ses_1", callID: "call_1" },
        { args: { code: `await fetch("http://localhost:4097/session", { method: "DELETE" });` } }
      )
    ).rejects.toThrow(GuardViolationError);
  });
});
