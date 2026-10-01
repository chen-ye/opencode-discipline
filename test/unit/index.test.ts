import { describe, it, expect } from "bun:test";
import { plugin, server, setup } from "../../src/index";

describe("Unified OpenCode v2 Plugin Entrypoint (`src/index.ts`)", () => {
  it("exports plugin object with id 'opencode-discipline' and setup function", () => {
    expect(plugin).toBeDefined();
    expect(plugin.id).toBe("opencode-discipline");
    expect(typeof plugin.setup).toBe("function");
  });

  it("exports server function for v1 compatibility", () => {
    expect(typeof server).toBe("function");
  });

  it("exports setup function", () => {
    expect(typeof setup).toBe("function");
  });

  it("server returns hooks object containing delegate_task tool and hook handlers", async () => {
    const mockClient = {
      createSession: async () => ({
        prompt: async () => ({ result: "ok" })
      })
    };
    const srv = await server({ client: mockClient, directory: process.cwd() }, { intentGateEnabled: true });
    expect(srv).toBeDefined();
    expect(srv.tool).toBeDefined();
    expect(srv.tool.delegate_task).toBeDefined();
    expect(srv.tool.monitor_start).toBeDefined();
    expect(srv.tool.monitor_stop).toBeDefined();
    expect(srv.tool.monitor_list).toBeDefined();
    expect(srv.tool.monitor_output).toBeDefined();
    expect(typeof srv["tool.definition"]).toBe("function");
    expect(typeof srv["tool.execute.before"]).toBe("function");
    expect(typeof srv["tool.execute.after"]).toBe("function");
    expect(typeof srv["chat.message"]).toBe("function");
    expect(typeof srv["experimental.chat.messages.transform"]).toBe("function");
    expect(typeof srv["experimental.session.compacting"]).toBe("function");
    expect(typeof srv.event).toBe("function");
  });
});
