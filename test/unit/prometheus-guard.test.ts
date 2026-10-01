import { describe, it, expect } from "bun:test";
import { createPrometheusGuard } from "../../src/guards/prometheus-guard";
import { GuardViolationError } from "../../src/types";

describe("prometheusGuard", () => {
  it("throws error when Prometheus edits non-markdown file like src/index.ts", () => {
    const guard = createPrometheusGuard();

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        agent: "prometheus",
        args: { filePath: "src/index.ts", content: "test" },
      });
    }).toThrow("Safety Violation: Prometheus is strictly restricted to drafting markdown (*.md) plans");

    expect(() => {
      guard.beforeToolExecute({
        tool: "edit",
        agent: "Prometheus",
        args: { filePath: "src/index.ts", edits: [] },
      });
    }).toThrow(GuardViolationError);
  });

  it("passes when Prometheus edits markdown file like plans/feature.md", () => {
    const guard = createPrometheusGuard();

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        agent: "prometheus",
        args: { filePath: "plans/feature.md", content: "# Plan" },
      });
    }).not.toThrow();

    expect(() => {
      guard.beforeToolExecute({
        tool: "edit",
        agent: "prometheus",
        args: { filePath: "plans/feature.markdown", edits: [] },
      });
    }).not.toThrow();
  });

  it("passes when non-prometheus agent edits non-markdown file like src/index.ts", () => {
    const guard = createPrometheusGuard();

    expect(() => {
      guard.beforeToolExecute({
        tool: "write",
        agent: "sisyphus",
        args: { filePath: "src/index.ts", content: "export const x = 1;" },
      });
    }).not.toThrow();

    expect(() => {
      guard.beforeToolExecute({
        tool: "edit",
        args: { filePath: "src/index.ts", edits: [] },
      });
    }).not.toThrow();
  });
});
