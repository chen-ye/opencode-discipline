# 1. Replacing Narrative Lore and Mythological Names with Empirical Domain Priming

Legacy agent frameworks used 2,000–4,000 token prompts saturated with fictional backstories, mythological persona names, and emotional roleplay. We replaced these with concise, self-describing role names (`orchestrator`, `planner`, `executor`, `explore`, `librarian`, `architect`, `analyst`, `critic`) and domain-primed operational directives (~50–80 lines) defining strict role boundaries, input/output schemas, and decision matrices, because frontier model evaluations prove that emotional roleplay and opaque naming degrade attention on operational constraint-following while crisp structural contracts maximize reliability.

## Status

Accepted

## Considered Options

- **Retain Narrative Prompts & Mythological Names**: Preserve full mythic backstories and opaque Greek persona names. Rejected because long discursive prompts dilute attention heads and opaque names obscure role routing in the UI and tool catalog.
- **Minimal Raw Stubs**: Strip prompts down to 5–10 lines without guidance. Rejected because models drift without clear role boundaries, Intent Gate verbalization rules, and delegation contracts.
- **Empirical Domain Priming & Self-Describing Roles (Selected)**: Provide high-density operational framing under self-describing role IDs: explicit domain, function, constraints, mandatory intent classification, and structured input/output contracts.

## Consequences

- Agent prompts in `templates/.agents/` are self-describing, human-readable, auditable, and easily customized.
- Procedural contracts (Intent Gate table, tool restriction frontmatter, 6-section delegation contract) are preserved without narrative fluff.
