import { describe, it, expect, afterAll } from "bun:test";
import { createMonitorTools, stopAllMonitors } from "../../src/tools/monitor";

describe("Monitor Tools", () => {
  const tools = createMonitorTools();

  afterAll(() => {
    stopAllMonitors();
  });

  it("starts, lists, reads output, and stops a background monitor process", async () => {
    const startRes = await tools.monitor_start.execute({
      command: "node -e 'console.log(\"monitor active\"); setInterval(() => {}, 1000)'",
      id: "test-mon",
    });
    expect(startRes.status).toBe("running");
    expect(startRes.id).toBe("test-mon");

    // Allow time for node process to emit stdout
    await new Promise((r) => setTimeout(r, 200));

    const listRes = await tools.monitor_list.execute();
    expect(listRes.count).toBeGreaterThanOrEqual(1);
    expect(listRes.monitors.some((m) => m.id === "test-mon")).toBe(true);

    const outRes = await tools.monitor_output.execute({ id: "test-mon" });
    expect(outRes.output).toContain("monitor active");

    const stopRes = await tools.monitor_stop.execute({ id: "test-mon" });
    expect(stopRes.status).toBe("stopped");
  });
});
