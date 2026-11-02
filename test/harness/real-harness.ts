import * as fs from "fs"
import * as path from "path"
import * as os from "os"
import * as crypto from "crypto"
import { execSync, spawn } from "child_process"
import {
  createOpencodeClient,
  type OpencodeClient,
} from "@opencode-ai/sdk"
import { MockInferenceProvider } from "./mock-provider"

export interface RealHarnessOptions {
  workspaceDir?: string
  serverPassword?: string
  pluginConfig?: Record<string, unknown>
  opencodeConfig?: Record<string, unknown>
  openchamberRouting?: Record<string, unknown>
  openchamberSettings?: Record<string, unknown>
  timeout?: number
  serverPort?: number
}

export class RealOpenCodeHarness {
  public static readonly activeHarnesses: Set<RealOpenCodeHarness> = new Set()
  private static exitHooksRegistered: boolean = false

  public static registerExitHooks(): void {
    if (this.exitHooksRegistered) return
    this.exitHooksRegistered = true

    const cleanupAll = () => {
      for (const harness of Array.from(this.activeHarnesses)) {
        try {
          harness.disposeSync()
        } catch {}
      }
    }

    process.on("exit", () => {
      cleanupAll()
    })
    process.on("SIGINT", () => {
      cleanupAll()
    })
    process.on("SIGTERM", () => {
      cleanupAll()
    })
  }

  public readonly mockProvider: MockInferenceProvider
  public server!: { url: string; close(): void }
  public client!: OpencodeClient
  public readonly serverPassword: string
  public readonly authHeader: string
  public readonly workspaceDir: string
  public url!: string
  public serverPid?: number
  public serverPort?: number
  private readonly isTemporaryWorkspace: boolean
  private readonly savedEnv: Record<string, string | undefined>
  private disposed: boolean = false
  private disposePromise?: Promise<void>

  constructor(options?: RealHarnessOptions) {
    RealOpenCodeHarness.registerExitHooks()
    RealOpenCodeHarness.activeHarnesses.add(this)
    this.mockProvider = new MockInferenceProvider(0)
    this.serverPassword = options?.serverPassword || crypto.randomUUID()
    this.authHeader =
      "Basic " + Buffer.from(`opencode:${this.serverPassword}`).toString("base64")

    if (options?.workspaceDir) {
      this.workspaceDir = options.workspaceDir
      this.isTemporaryWorkspace = false
    } else {
      this.workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-discipline-e2e-"))
      this.isTemporaryWorkspace = true
    }
    this.savedEnv = {
      PATH: process.env.PATH,
      NODE_PATH: process.env.NODE_PATH,
      OPENCODE_PASSWORD: process.env.OPENCODE_PASSWORD,
      OPENCODE_SERVER_PASSWORD: process.env.OPENCODE_SERVER_PASSWORD,
      OPENCODE_CONFIG_CONTENT: process.env.OPENCODE_CONFIG_CONTENT,
      OPENCHAMBER_DATA_DIR: process.env.OPENCHAMBER_DATA_DIR,
      XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
      XDG_DATA_HOME: process.env.XDG_DATA_HOME,
      XDG_STATE_HOME: process.env.XDG_STATE_HOME,
      XDG_CACHE_HOME: process.env.XDG_CACHE_HOME,
    }
  }

  public async init(options?: RealHarnessOptions): Promise<void> {
    if (!fs.existsSync(this.workspaceDir)) {
      fs.mkdirSync(this.workspaceDir, { recursive: true })
    }

    try {
      execSync("git init", { cwd: this.workspaceDir, stdio: "ignore" })
      execSync("git config user.email test@opencode-discipline.test", {
        cwd: this.workspaceDir,
        stdio: "ignore",
      })
      execSync("git config user.name Test", {
        cwd: this.workspaceDir,
        stdio: "ignore",
      })
    } catch {
      // Non-fatal if git is already initialized
    }

    const localNodeModules = path.resolve(process.cwd(), "node_modules")
    try {
      fs.symlinkSync(localNodeModules, path.join(this.workspaceDir, "node_modules"), "dir")
    } catch {}

    const allocatedPort =
      options?.serverPort ??
      (await (async () => {
        const dummy = Bun.serve({ port: 0, fetch: () => new Response("") })
        const p = dummy.port
        dummy.stop(true)
        return p
      })())
    this.serverPort = allocatedPort
    this.url = `http://127.0.0.1:${allocatedPort}`

    const openchamberDataDir = path.join(this.workspaceDir, ".config", "openchamber")
    fs.mkdirSync(openchamberDataDir, { recursive: true })
    if (options?.openchamberRouting) {
      fs.writeFileSync(
        path.join(openchamberDataDir, "routing.json"),
        JSON.stringify(options.openchamberRouting, null, 2),
        "utf8"
      )
    }
    if (options?.openchamberSettings) {
      fs.writeFileSync(
        path.join(openchamberDataDir, "settings.json"),
        JSON.stringify(options.openchamberSettings, null, 2),
        "utf8"
      )
    }

    const pluginDir = path.resolve(process.cwd())
    const pluginConfig = {
      serverUrl: this.url,
      openchamberDataDir,
      ...options?.pluginConfig,
    }
    const opencodeConfig = {
      plugin: [[pluginDir, pluginConfig]],
      plugins: [pluginDir, { package: pluginDir, options: pluginConfig }],
      model: "openai/gpt-4o",
      permission: {
        "*": "allow",
      },
      provider: {
        openai: {
          npm: "@ai-sdk/openai-compatible",
          options: {
            baseURL: `${this.mockProvider.url}/v1`,
            apiKey: "sk-mock-key-12345",
          },
          models: {
            "gpt-4o": {
              name: "GPT-4o",
              variants: {
                low: { reasoningEffort: "low" },
                medium: { reasoningEffort: "medium" },
                high: { reasoningEffort: "high" },
              },
            },
            "gpt-4o-mini": {
              name: "GPT-4o Mini",
              variants: {
                low: { reasoningEffort: "low" },
                medium: { reasoningEffort: "medium" },
                high: { reasoningEffort: "high" },
              },
            },
          },
        },
      },
      ...options?.opencodeConfig,
    }

    const localBinDir = path.resolve(process.cwd(), "node_modules/.bin")
    process.env.PATH = `${localBinDir}:${process.env.PATH}`
    process.env.NODE_PATH = localNodeModules
    delete process.env.OPENCODE_PASSWORD
    process.env.OPENCODE_SERVER_PASSWORD = this.serverPassword
    process.env.OPENCODE_CONFIG_CONTENT = JSON.stringify(opencodeConfig)
    process.env.OPENCHAMBER_DATA_DIR = openchamberDataDir
    process.env.XDG_CONFIG_HOME = path.join(this.workspaceDir, ".config")
    process.env.XDG_DATA_HOME = path.join(this.workspaceDir, ".local", "share")
    process.env.XDG_STATE_HOME = path.join(this.workspaceDir, ".local", "state")
    process.env.XDG_CACHE_HOME = path.join(this.workspaceDir, ".cache")

    fs.writeFileSync(
      path.join(this.workspaceDir, "opencode.json"),
      JSON.stringify(opencodeConfig, null, 2),
      "utf8"
    )
    const binary = path.resolve(process.cwd(), "node_modules/.bin/opencode")
    const serverTimeout = options?.timeout ?? 20000
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      OPENCODE_SERVER_PASSWORD: this.serverPassword,
      OPENCODE_CONFIG_CONTENT: JSON.stringify(opencodeConfig),
      OPENCHAMBER_DATA_DIR: openchamberDataDir,
      XDG_CONFIG_HOME: path.join(this.workspaceDir, ".config"),
      XDG_DATA_HOME: path.join(this.workspaceDir, ".local", "share"),
      XDG_STATE_HOME: path.join(this.workspaceDir, ".local", "state"),
      XDG_CACHE_HOME: path.join(this.workspaceDir, ".cache"),
    }
    delete childEnv.OPENCODE_PASSWORD
    const serverProc = spawn(binary, ["serve", "--hostname=127.0.0.1", `--port=${allocatedPort}`], {
      cwd: this.workspaceDir,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
    })
    if (process.env.OPENCODE_PRINT_LOGS === "1") {
      serverProc.stdout?.pipe(process.stdout);
      serverProc.stderr?.pipe(process.stderr);
    }

    const serverUrl = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        try { serverProc.kill("SIGTERM"); } catch {}
        reject(new Error(`Timeout waiting for OpenCode server to start after ${serverTimeout}ms`))
      }, serverTimeout)

      let output = ""
      serverProc.stdout?.on("data", (chunk: Buffer) => {
        output += chunk.toString("utf8")
        const match = output.match(/listening on\s+(https?:\/\/[^\s]+)/)
        if (match) {
          clearTimeout(timer)
          resolve(match[1])
        }
      })
      serverProc.stderr?.on("data", (chunk: Buffer) => {
        output += chunk.toString("utf8")
      })
      serverProc.on("exit", (code) => {
        clearTimeout(timer)
        reject(new Error(`OpenCode server exited with code ${code}. Output:\n${output}`))
      })
    })

    this.server = {
      url: serverUrl,
      close() {
        try { serverProc.kill("SIGTERM"); } catch {}
      }
    }
    this.url = serverUrl
    this.serverPort = allocatedPort
    this.serverPid = serverProc.pid

    this.client = createOpencodeClient({
      baseUrl: this.server.url,
      headers: {
        Authorization: this.authHeader,
      },
      directory: this.workspaceDir,
    })
  }

  public async createSession(options?: { title?: string; model?: any; agent?: string }): Promise<any> {
    const res = await fetch(`${this.url}/api/session`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: this.authHeader,
      },
      body: JSON.stringify({
        title: options?.title || "Test Session",
        model: options?.model || { providerID: "openai", id: "gpt-4o" },
        agent: options?.agent,
      }),
    })
    const json = await res.json()
    return json.data ?? json
  }

  public async promptSession(
    sessionID: string,
    userText: string,
    options?: {
      agent?: string
      model?: { providerID: string; modelID: string }
    }
  ): Promise<any> {
    const res = await fetch(`${this.url}/api/session/${sessionID}/prompt`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: this.authHeader,
      },
      body: JSON.stringify({
        text: userText,
        agent: options?.agent,
        model: options?.model,
      }),
    })
    return await res.json()
  }

  public async getSessionMessages(sessionID: string): Promise<any[]> {
    const res = await fetch(`${this.url}/api/session/${sessionID}/message`, {
      headers: { Authorization: this.authHeader },
    })
    const json = await res.json()
    return json.data ?? (Array.isArray(json) ? json : [])
  }

  public findServerPid(port: number): number | undefined {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const out = execSync(`lsof -i :${port} -sTCP:LISTEN -t`, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim()
        if (out) {
          const pid = parseInt(out.split("\n")[0], 10)
          if (!isNaN(pid) && pid > 0) return pid
        }
      } catch {}

      try {
        const out = execSync(`ss -tlpn sport = :${port}`, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim()
        const match = out.match(/pid=(\d+)/)
        if (match) {
          const pid = parseInt(match[1], 10)
          if (!isNaN(pid) && pid > 0) return pid
        }
      } catch {}

      try {
        const out = execSync(`pgrep -P ${process.pid}`, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim()
        if (out) {
          const pids = out.split(/\s+/).map((p: string) => parseInt(p, 10))
          for (const p of pids) {
            if (!isNaN(p) && p > 0) {
              try {
                const cmd = execSync(`ps -p ${p} -o args=`, {
                  encoding: "utf8",
                  stdio: ["ignore", "pipe", "ignore"],
                }).trim()
                if (cmd.includes("opencode") && (cmd.includes(`--port=${port}`) || cmd.includes("--port=0"))) {
                  return p
                }
              } catch {}
            }
          }
        }
      } catch {}

      if (attempt < 2) {
        try {
          execSync("sleep 0.02")
        } catch {}
      }
    }
    return undefined
  }

  private isSafeToKill(pid?: number): boolean {
    if (!pid || pid <= 1 || pid === process.pid) return false
    try {
      const cmd = execSync(`ps -p ${pid} -o args=`, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim()
      return !cmd.includes("opencode web")
    } catch {
      return false
    }
  }

  private getProcessTree(pid: number): number[] {
    const descendants: number[] = []
    const visited = new Set<number>()

    const collect = (parentPid: number) => {
      if (visited.has(parentPid)) return
      visited.add(parentPid)

      try {
        const pgrepOut = execSync(`pgrep -P ${parentPid}`, {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim()
        if (pgrepOut) {
          const childPids = pgrepOut
            .split(/\s+/)
            .map((p: string) => parseInt(p, 10))
            .filter((p: number) => !isNaN(p) && p > 0 && p !== process.pid && this.isSafeToKill(p))
          for (const childPid of childPids) {
            descendants.push(childPid)
            collect(childPid)
          }
        }
      } catch {}
    }

    collect(pid)
    return descendants
  }

  private terminateProcessTree(rootPid: number | undefined): void {
    if (!rootPid || !this.isSafeToKill(rootPid)) {
      return
    }

    try {
      const cmd = execSync(`ps -p ${rootPid} -o args=`, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim()
      if (!cmd.includes("opencode") || cmd.includes("opencode web")) {
        return
      }
    } catch {
      return
    }

    const descendants = this.getProcessTree(rootPid)

    try {
      const pgidOut = execSync(`ps -o pgid= -p ${rootPid}`, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim()
      const pgid = parseInt(pgidOut, 10)
      const myPgid = typeof (process as any).getpgrp === "function" ? (process as any).getpgrp() : process.pid
      if (pgid === rootPid && pgid !== myPgid && pgid !== process.pid && pgid > 1) {
        try {
          process.kill(-pgid, "SIGTERM")
        } catch {}
      }
    } catch {}

    for (const p of descendants) {
      if (this.isSafeToKill(p)) {
        try {
          process.kill(p, "SIGTERM")
        } catch {}
      }
    }

    try {
      process.kill(rootPid, "SIGTERM")
    } catch {}

    try {
      execSync("sleep 0.05")
    } catch {}

    for (const p of [...descendants, rootPid]) {
      if (this.isSafeToKill(p)) {
        try {
          process.kill(p, 0)
          process.kill(p, "SIGKILL")
        } catch {}
      }
    }
  }

  public disposeSync(): void {
    if (this.disposed) return
    this.disposed = true
    RealOpenCodeHarness.activeHarnesses.delete(this)

    try {
      (this.mockProvider as any)?.server?.stop(true)
    } catch {}

    try {
      this.server?.close()
    } catch {}

    this.terminateProcessTree(this.serverPid)

    if (this.serverPort && this.serverPort !== 4096) {
      const lingering = this.findServerPid(this.serverPort)
      if (lingering && lingering !== process.pid) {
        try {
          const cmd = execSync(`ps -p ${lingering} -o args=`, {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          }).trim()
          if (cmd.includes("opencode") && !cmd.includes("opencode web")) {
            process.kill(lingering, "SIGKILL")
          }
        } catch {}
      }
    }

    for (const [key, value] of Object.entries(this.savedEnv)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }

    if (this.isTemporaryWorkspace && this.workspaceDir && fs.existsSync(this.workspaceDir)) {
      try {
        fs.rmSync(this.workspaceDir, { recursive: true, force: true })
      } catch {}
    }
  }

  public async dispose(): Promise<void> {
    if (this.disposed) return
    if (this.disposePromise) return this.disposePromise

    this.disposePromise = (async () => {
      this.disposed = true
      RealOpenCodeHarness.activeHarnesses.delete(this)

      try {
        await this.mockProvider?.stop()
      } catch {}

      try {
        this.server?.close()
      } catch {}

      this.terminateProcessTree(this.serverPid)

      if (this.serverPort && this.serverPort !== 4096) {
        const lingering = this.findServerPid(this.serverPort)
        if (lingering && lingering !== process.pid) {
          try {
            const cmd = execSync(`ps -p ${lingering} -o args=`, {
              encoding: "utf8",
              stdio: ["ignore", "pipe", "ignore"],
            }).trim()
            if (cmd.includes("opencode") && !cmd.includes("opencode web")) {
              process.kill(lingering, "SIGKILL")
            }
          } catch {}
        }
      }

      if (this.serverPid) {
        for (let i = 0; i < 20; i++) {
          try {
            process.kill(this.serverPid, 0)
            await new Promise((r) => setTimeout(r, 25))
          } catch {
            break
          }
        }
      }

      for (const [key, value] of Object.entries(this.savedEnv)) {
        if (value === undefined) {
          delete process.env[key]
        } else {
          process.env[key] = value
        }
      }

      if (this.isTemporaryWorkspace && this.workspaceDir && fs.existsSync(this.workspaceDir)) {
        try {
          fs.rmSync(this.workspaceDir, { recursive: true, force: true })
        } catch {}
      }
    })()

    return this.disposePromise
  }
}

export async function createRealOpenCodeHarness(
  options?: RealHarnessOptions
): Promise<RealOpenCodeHarness> {
  const harness = new RealOpenCodeHarness(options)
  await harness.init(options)
  return harness
}
