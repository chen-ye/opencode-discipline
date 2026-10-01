import { test, expect } from "bun:test";
import * as pluginModule from "@opencode-ai/plugin";
import * as sdkModule from "@opencode-ai/sdk";

test("resolve @opencode-ai/plugin and @opencode-ai/sdk successfully", () => {
  expect(pluginModule).toBeDefined();
  expect(sdkModule).toBeDefined();
});
