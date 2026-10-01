import { describe, it, expect } from "bun:test";
import { createBoulderContinuation, DEFAULT_BOULDER_PROMPT } from "../../src/continuation/boulder";

describe("boulder continuation loop", () => {
  it("dispatches prompt on session.idle when pending or in_progress todos exist", async () => {
    let promptCalledWith: string | null = null;
    const sessionPrompt = async (text: string) => {
      promptCalledWith = text;
    };

    const boulder = createBoulderContinuation({
      sessionPrompt,
      debounceMs: 50,
    });

    const event = {
      type: "session.idle",
      todos: [
        { status: "completed" },
        { status: "pending" },
      ],
    };

    await boulder.onEvent(event);

    expect(promptCalledWith).toBe(DEFAULT_BOULDER_PROMPT);
  });

  it("suppresses second immediate session.idle event by debounce and single-flight lock", async () => {
    let promptCount = 0;
    const sessionPrompt = async () => {
      promptCount++;
    };

    const boulder = createBoulderContinuation({
      sessionPrompt,
      debounceMs: 500,
    });

    const event = {
      type: "session.idle",
      todos: [{ status: "in_progress" }],
    };

    // First event
    await boulder.onEvent(event);
    expect(promptCount).toBe(1);

    // Immediate second event (suppressed by debounce / single-flight)
    await boulder.onEvent(event);
    expect(promptCount).toBe(1);
  });

  it("does not dispatch prompt when all todos are completed or no incomplete todos exist", async () => {
    let promptCalled = false;
    const sessionPrompt = async () => {
      promptCalled = true;
    };

    const boulder = createBoulderContinuation({
      sessionPrompt,
    });

    const eventCompleted = {
      type: "session.idle",
      todos: [
        { status: "completed" },
        { status: "completed" },
      ],
    };

    await boulder.onEvent(eventCompleted);
    expect(promptCalled).toBe(false);

    const eventEmpty = {
      type: "session.idle",
      todos: [],
    };

    await boulder.onEvent(eventEmpty);
    expect(promptCalled).toBe(false);
  });

  it("releases single-flight lock safely even if sessionPrompt throws an error", async () => {
    let attempt = 0;
    const sessionPrompt = async () => {
      attempt++;
      if (attempt === 1) {
        throw new Error("Prompt failed");
      }
    };

    const boulder = createBoulderContinuation({
      sessionPrompt,
      debounceMs: 0, // no debounce delay for test
    });

    const event = {
      type: "session.idle",
      todos: [{ status: "pending" }],
    };

    // First call throws
    await expect(boulder.onEvent(event)).rejects.toThrow("Prompt failed");

    // Second call should succeed because lock was released in finally block
    await boulder.onEvent(event);
    expect(attempt).toBe(2);
  });
});
