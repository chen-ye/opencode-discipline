# 3. Discarding Hashline in Favor of Whitespace-Tolerant String Replacement

OmO 5.x ported Hashline (`LINE#ID`), prefixing every line from `read` with a 2-character xxHash32 hash and requiring edits to anchor to those tags. We deliberately diverged and omitted Hashline from `opencode-discipline` in favor of standard whitespace-tolerant string replacement (`edit`), because empirical benchmarks on Gemini 3 models showed Hashline causes a severe -25.0 pp drop in editing reliability on indentation-sensitive languages (Python) and imposes a 30–40% token bloat on all read operations.

## Status

Accepted

## Considered Options

- **Port OmO Hashline (`LINE#ID`)**: Tag lines with hashes and enforce hash matching in `edit`. Rejected because while it marginally helps bracketed languages (+5 pp in TypeScript), it disrupts Gemini's attention on significant whitespace in Python (-25 pp) and inflates input token costs on every file read.
- **Unified Diff Patching (`apply_patch`)**: Require models to generate unified diff headers. Rejected because frontier models frequently produce minor chunk-header miscalculations, leading to patch rejection loops.
- **Whitespace-Tolerant String Replacement (Selected)**: Rely on standard `edit` (`path`, `oldString`, `newString`) paired with the mandatory `writeExistingFileGuard` (enforcing that files are read before modification).

## Consequences

- No prompt token tax on `read` output (clean code without hash prefixes).
- Zero language-specific formatting penalties across polyglot workspaces (Python, YAML, Markdown, TypeScript).
- Safety is maintained through `writeExistingFileGuard` rather than line hashing.
