import { spawn, type ChildProcess } from "node:child_process";

export interface ManagedMonitor {
  id: string;
  command: string;
  pid?: number | undefined;
  process: ChildProcess;
  startedAt: number;
  buffer: string[];
  status: "running" | "stopped" | "failed";
  exitCode?: number | null | undefined;
}

const MAX_BUFFER_LINES = 1000;
const activeMonitors = new Map<string, ManagedMonitor>();

export function getActiveMonitors(): ManagedMonitor[] {
  return Array.from(activeMonitors.values());
}

export function stopAllMonitors(): void {
  for (const monitor of activeMonitors.values()) {
    try {
      if (monitor.status === "running") {
        monitor.process.kill("SIGTERM");
      }
    } catch {}
  }
  activeMonitors.clear();
}

export function createMonitorTools(options?: { workspaceRoot?: string }) {
  const cwd = options?.workspaceRoot || process.cwd();

  const monitorStart = {
    description: "Start a background watcher or dev server process (e.g., 'npm run dev', test watcher, log streamer).",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Shell command string to execute in background" },
        id: { type: "string", description: "Optional unique name/ID for this monitor" },
      },
      required: ["command"],
    },
    async execute(args: { command: string; id?: string }) {
      const id = args.id || `mon_${Date.now()}`;
      if (activeMonitors.has(id)) {
        const existing = activeMonitors.get(id)!;
        if (existing.status === "running") {
          return { error: `Monitor '${id}' is already running with PID ${existing.pid}` };
        }
      }

      const child = spawn(args.command, {
        shell: true,
        cwd,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
      });

      const monitor: ManagedMonitor = {
        id,
        command: args.command,
        pid: child.pid,
        process: child,
        startedAt: Date.now(),
        buffer: [],
        status: "running",
      };

      const appendLine = (line: string) => {
        monitor.buffer.push(line);
        if (monitor.buffer.length > MAX_BUFFER_LINES) {
          monitor.buffer.shift();
        }
      };

      child.stdout?.on("data", (chunk: Buffer) => {
        const str = chunk.toString("utf8");
        for (const l of str.split("\n")) {
          if (l) appendLine(l);
        }
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        const str = chunk.toString("utf8");
        for (const l of str.split("\n")) {
          if (l) appendLine(`[stderr] ${l}`);
        }
      });

      child.on("exit", (code) => {
        monitor.status = code === 0 ? "stopped" : "failed";
        monitor.exitCode = code;
      });

      activeMonitors.set(id, monitor);

      return {
        id,
        pid: child.pid,
        command: args.command,
        status: "running",
        message: `Monitor started. Inspect logs with monitor_output(id="${id}"). Stop with monitor_stop(id="${id}").`,
      };
    },
  };

  const monitorStop = {
    description: "Stop a running background monitor process.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Monitor ID to stop" },
      },
      required: ["id"],
    },
    async execute(args: { id: string }) {
      const monitor = activeMonitors.get(args.id);
      if (!monitor) {
        return { error: `No monitor found with ID '${args.id}'` };
      }

      try {
        if (monitor.status === "running") {
          if (process.platform !== "win32" && monitor.pid) {
            try {
              process.kill(-monitor.pid, "SIGTERM");
            } catch {
              monitor.process.kill("SIGTERM");
            }
          } else {
            monitor.process.kill("SIGTERM");
          }
          monitor.status = "stopped";
        }
      } catch (err) {
        return { error: `Failed to terminate monitor process: ${err}` };
      }

      return { id: args.id, status: "stopped", message: `Monitor '${args.id}' stopped.` };
    },
  };

  const monitorList = {
    description: "List all background monitor processes and their status.",
    parameters: { type: "object", properties: {} },
    async execute() {
      const list = Array.from(activeMonitors.values()).map((m) => ({
        id: m.id,
        command: m.command,
        pid: m.pid,
        status: m.status,
        uptimeSeconds: Math.round((Date.now() - m.startedAt) / 1000),
        exitCode: m.exitCode,
      }));
      return { count: list.length, monitors: list };
    },
  };

  const monitorOutput = {
    description: "Retrieve recent log output from a background monitor.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Monitor ID to inspect" },
        lines: { type: "number", description: "Number of recent lines to retrieve (default: 50)" },
      },
      required: ["id"],
    },
    async execute(args: { id: string; lines?: number }) {
      const monitor = activeMonitors.get(args.id);
      if (!monitor) {
        return { error: `No monitor found with ID '${args.id}'` };
      }
      const count = args.lines ?? 50;
      const recent = monitor.buffer.slice(-count);
      return {
        id: args.id,
        status: monitor.status,
        linesCount: recent.length,
        output: recent.join("\n"),
      };
    },
  };

  return {
    monitor_start: monitorStart,
    monitor_stop: monitorStop,
    monitor_list: monitorList,
    monitor_output: monitorOutput,
  };
}
