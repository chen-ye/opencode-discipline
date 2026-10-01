import { describe, it, expect } from "bun:test"
import * as fs from "fs"
import * as path from "path"
import * as os from "os"
import { createRealOpenCodeHarness } from "../harness/real-harness"

describe("RealOpenCodeHarness", () => {
  it("#given a request to spin up RealOpenCodeHarness #when initialized #then boots server, connects client, and isolates XDG", async () => {
      const hostShareOpencode = path.join(os.homedir(), ".local", "share", "opencode")
      const hostShareExistsBefore = fs.existsSync(hostShareOpencode)
      const hostShareStatBefore = hostShareExistsBefore ? fs.statSync(hostShareOpencode).mtimeMs : 0

      const harness = await createRealOpenCodeHarness()

      try {
        expect(harness.url).toBeDefined()
        expect(harness.client).toBeDefined()
        expect(harness.workspaceDir).toBeDefined()
        expect(fs.existsSync(harness.workspaceDir)).toBe(true)

        // Verify XDG isolation
        expect(process.env.XDG_CONFIG_HOME).toBe(path.join(harness.workspaceDir, ".config"))
        expect(process.env.XDG_DATA_HOME).toBe(path.join(harness.workspaceDir, ".local", "share"))
        expect(process.env.XDG_STATE_HOME).toBe(path.join(harness.workspaceDir, ".local", "state"))
        expect(process.env.XDG_CACHE_HOME).toBe(path.join(harness.workspaceDir, ".cache"))

        // Verify server connection & session creation
        const session = await harness.createSession({ title: "Harness Smoke Test" })
        expect(session).toBeDefined()
      } finally {
        await harness.dispose()
      }

      // Verify workspace cleaned up
      expect(fs.existsSync(harness.workspaceDir)).toBe(false)

      // Verify host ~/.local/share/opencode was completely untouched
      const hostShareExistsAfter = fs.existsSync(hostShareOpencode)
      if (hostShareExistsBefore && hostShareExistsAfter) {
        const hostShareStatAfter = fs.statSync(hostShareOpencode).mtimeMs
        expect(hostShareStatAfter).toBe(hostShareStatBefore)
      }
    },
    30_000
  )
})
