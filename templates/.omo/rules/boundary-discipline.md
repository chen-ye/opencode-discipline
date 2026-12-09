# Boundary Discipline Rule

## Core Directives

1. **System Boundary Concentration**: Concentrate all validation, parsing, and type narrowing strictly at untrusted system boundaries: CLI input flags, configuration file parsers, network request handlers, and external tool execution arguments.
2. **Parse, Don't Validate**: Convert raw external data into branded, strictly typed domain models at the boundary (e.g., using Zod or Effect Schema). Internal domain layers should receive clean, verified types that make invalid states unrepresentable.
3. **Trust Internal Types**: Keep business logic clean and pure. Once data has passed boundary parsing, trust internal types implicitly rather than littering core algorithms with redundant defensive null checks.
4. **Zero Type Suppression**: Never use `as any`, `@ts-ignore`, or `@ts-expect-error`. If the type system is complaining, your model of the domain or your boundary parsing is incomplete.
5. **Exhaustive Variant Discipline**: When handling discriminated unions or enumerated actions, always exhaust all variants. Use the `never` type in the default/fallthrough branch to catch unhandled cases at compile time.
