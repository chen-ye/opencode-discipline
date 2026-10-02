# 6. Decoupling Internal Reconnaissance from External Reference Grep

We initially merged third-party library research into general tool access inside the lead orchestrator. We reversed this and established two dedicated, read-only subagents (`templates/.agents/explore.md` and `templates/.agents/librarian.md`) enforcing a clean separation between internal repository reconnaissance and external ground-truth retrieval, because running external web searches inside the main agent floods the context window with thousands of tokens of third-party documentation, degrading attention over local codebase constraints.

## Status

Accepted (Reversed initial omission after evaluation)

## Considered Options

- **Single General Search Agent**: Combine repository grep and external documentation lookup into one generic search agent. Rejected because local search requires fast, scoped repository indexing (`glob`, `grep`), whereas external research requires an explicit, multi-phase verification protocol.
- **Direct Orchestrator Search**: Allow Sisyphus or Prometheus to run `websearch` and `read` on external docs directly. Rejected because it causes severe context pollution and leads models to hallucinate outdated API patterns from training data instead of pinning current versions.
- **Decoupled Internal vs. External Grep (Selected, Ported from OmO)**:
  - `explore`: Contextual Grep for internal codebase structure, conventions, and call paths.
  - `librarian`: Reference Grep for external packages, enforcing date awareness (current year), manifest version pinning (`package.json`), official sitemap discovery, and GitHub permalinks.

## Consequences

- The main session remains unpolluted by multi-page external documentation chunks.
- External research returns condensed, version-accurate TypeScript signatures and production code patterns.
