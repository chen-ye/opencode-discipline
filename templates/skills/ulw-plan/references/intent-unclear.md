# ulw-plan — Intent Unclear Workflow

Use this reference when the user's request is open-ended, architectural, or ambiguous (e.g., "Make auth better", "Clean up technical debt", "Improve performance").

---

## 1. Adopt Best-Practice Defaults

When the brief is vague, asking endless basic questions offloads the engineering job onto the user.
1. **Research Maximally**: Use `subagent` with `agent: "explore"` / `"librarian"` (category `"research"`) to map existing architecture, frameworks, and patterns.
2. **Derive the Ideal State**: Formulate what a frictionless, senior-grade implementation looks like for the affected user.
3. **Adopt and Announce Defensible Defaults**:
   - For internal algorithms, error hierarchies, or file modularization, choose industry standard best practices.
   - Explicitly announce the adopted defaults in your brief:
     > *"Intent is open-ended. I have researched existing conventions and adopted best-practice defaults: [X, Y, Z]. I will proceed with this architecture unless you specify otherwise."*
   - If genuine strategic trade-offs remain, ask the user via OpenCode's native `question` tool.

---

## 2. Automated Dual Adversarial Review

Because the request was open-ended, the risk of unexamined assumptions is higher:
1. Dispatch parallel review lanes via `subagent` to `architect` (category `"hard"`) and `critic` (category `"hard"`).
2. Probe for:
   - Scope creep (adding unrequested features under the guise of "cleanup").
   - Breaking changes to external callers or unverified file references.
   - Concurrency, hook ordering, or state-sharing hazards.
3. Incorporate findings into the plan in `openchamber_knowledge` (`knowledge.save`) before requesting final user sign-off.
