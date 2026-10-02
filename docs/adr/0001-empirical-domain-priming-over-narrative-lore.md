# 1. Replacing Narrative Lore with Empirical Domain Priming in Agent Prompts

OmO 5.x used 2,000–4,000 token prompts saturated with fictional backstories and emotional roleplay ("Why Sisyphus? Humans roll their boulder every day. SF Bay Area engineer"). We replaced these with concise, domain-primed operational directives (~50–80 lines) defining strict role boundaries, input/output schemas, and decision matrices, because frontier model research (specifically Gemini 3.8) proves that emotional manipulation and roleplay degrade attention on operational constraint-following while crisp structural contracts maximize reliability.

## Status

Accepted

## Considered Options

- **Retain OmO 5.x Narrative Prompts**: Preserve full mythic backstories, emotional manipulation lines, and Bay Area cultural roleplay. Rejected because long discursive prompts dilute attention heads and increase prompt token costs without improving instruction fidelity on Gemini 3.x.
- **Minimal Raw Stubs**: Strip prompts down to 5–10 lines without guidance. Rejected because models drift without clear role boundaries, Intent Gate verbalization rules, and delegation contracts.
- **Empirical Domain Priming (Selected)**: Provide high-density operational framing: explicit domain, function, constraints, mandatory intent classification, and structured input/output contracts.

## Consequences

- Agent prompts in `templates/.agents/` are human-readable, auditable, and easily customized.
- Procedural patterns from OmO (Intent Gate table, tool restriction frontmatter, 6-section delegation contract) are preserved without the narrative fluff.
