import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import { MockInferenceProvider } from "../harness/mock-provider"

describe("MockInferenceProvider", () => {
  let provider: MockInferenceProvider

  beforeEach(() => {
    provider = new MockInferenceProvider(0)
  })

  afterEach(async () => {
    await provider.close()
  })

  it("#given a running mock provider #when fetching chat completions with streaming #then returns valid SSE stream and records request", async () => {
    provider.enqueueToolCall("read_file", { path: "package.json" })

    const res = await fetch(`${provider.url}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o",
        stream: true,
        messages: [{ role: "user", content: "read package.json" }],
      }),
    })

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toContain("text/event-stream")

    const text = await res.text()
    expect(text).toContain("data: ")
    expect(text).toContain("read_file")
    expect(text).toContain("[DONE]")

    const requests = provider.getRecordedRequests()
    expect(requests.length).toBe(1)
    expect(requests[0].method).toBe("POST")
    expect(requests[0].url).toContain("/v1/chat/completions")
    expect((requests[0].body as any).stream).toBe(true)
  })

  it("#given a mock provider #when closing the provider #then port is released and server closed", async () => {
    const port = provider.port
    expect(port).toBeGreaterThan(0)

    await provider.close()

    // Subsequent fetch should fail or throw connection refused
    let failed = false
    try {
      await fetch(`http://127.0.0.1:${port}/v1/models`, {
        signal: AbortSignal.timeout(1000),
      })
    } catch {
      failed = true
    }
    expect(failed).toBe(true)
  })
})
