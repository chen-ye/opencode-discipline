import * as fs from "fs"
import * as path from "path"
import * as os from "os"
import * as crypto from "crypto"
import { execSync } from "child_process"
import {
  createOpencodeServer,
  createOpencodeClient,
  type OpencodeClient,
} from "@opencode-ai/sdk"
import { MockInferenceProvider } from "./mock-provider"

export interface RealHarnessOptions {
  workspaceDir?: string
  serverPassword?: string
  pluginConfig?: Record<string, unknown>
  opencodeConfig?: Record<string, unknown>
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
      OPENCODE_SERVER_PASSWORD: process.env.OPENCODE_SERVER_PASSWORD,
      OPENCODE_CONFIG_CONTENT: process.env.OPENCODE_CONFIG_CONTENT,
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

    const pluginPath = path.resolve(process.cwd(), "src/index.ts")
    const pluginConfig = {
      serverUrl: this.url,
      ...options?.pluginConfig,
    }
    const pluginEntry = [[pluginPath, pluginConfig]]
    const opencodeConfig = {
      plugin: pluginEntry,
      plugins: [pluginPath, { package: pluginPath, options: pluginConfig }],
      db: ":memory:",
      model: "mock-provider/mock-model",
      permission: {
        "*": "ask",
      },
      provider: {
        "mock-provider": {
          npm: "@ai-sdk/openai-compatible",
          name: "Mock Provider",
          options: {
            baseURL: `${this.mockProvider.url}/v1`,
            apiKey: "mock-api-key",
          },
          models: {
            "mock-model": {
              name: "Mock Model",
            },
          },
        },
      },
      ...options?.opencodeConfig,
    }

    process.env.OPENCODE_SERVER_PASSWORD = this.serverPassword
    process.env.OPENCODE_CONFIG_CONTENT = JSON.stringify(opencodeConfig)
    process.env.XDG_CONFIG_HOME = path.join(this.workspaceDir, ".config")
    process.env.XDG_DATA_HOME = path.join(this.workspaceDir, ".local", "share")
    process.env.XDG_STATE_HOME = path.join(this.workspaceDir, ".local", "state")
    process.env.XDG_CACHE_HOME = path.join(this.workspaceDir, ".cache")

    this.server = await createOpencodeServer({
      port: allocatedPort,
      config: opencodeConfig as any,
      timeout: options?.timeout ?? 20000,
    })
    this.url = this.server.url
    try {
      const urlObj = new URL(this.server.url)
      this.serverPort = parseInt(urlObj.port, 10)
      this.serverPid = this.findServerPid(this.serverPort)
    } catch {}

    this.client = createOpencodeClient({
      baseUrl: this.server.url,
      headers: {
        Authorization: this.authHeader,
      },
      directory: this.workspaceDir,
    })
  }

  public async createSession(options?: { title?: string }): Promise<any> {
    const res = await this.client.session.create({
      body: { title: options?.title || "Test Session" },
      query: { directory: this.workspaceDir },
    })
    return res.data ?? res
  }

  public async promptSession(
    sessionID: string,
    userText: string,
    options?: {
      agent?: string
      model?: { providerID: string; modelID: string }
    }
  ): Promise<any> {
    return await this.client.session.prompt({
      path: { id: sessionID },
      query: { directory: this.workspaceDir },
      body: {
        parts: [{ type: "text", text: userText }],
        agent: options?.agent,
        model: options?.model,
      },
    })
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
