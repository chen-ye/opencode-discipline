# Test Discipline Rule

## Core Directives

1. **Test Behavior, Not Implementation**: Call code the way its consumers and public APIs do. Assert the observable outcome against literal expected values. Never assert private internal call counts or mock functions that mirror the implementation.
2. **Failing-First Proof**: For new features or bug fixes, produce a failing-first proof (unit test or deterministic reproduction) before modifying production code. A test written after code is written is prone to testing what the code does rather than what it should do.
3. **Characterization Baseline**: When modifying existing behavior, write a characterization test first that passes on the unchanged code to pin down the existing contract and prevent regressions.
4. **Falsifiable Assertions**: If a test would still pass when the imported function returns `undefined` or a no-op stub, rewrite the assertion or delete the test. Tautological tests are technical debt.
5. **Hermetic & Deterministic**: Tests must run isolated from external network services, live API keys, and machine-local paths. Use deterministic mock providers and temporary sandboxed directories (`mktemp`).
6. **No Test Deletion to Pass**: Never delete, comment out, or weaken a failing test to achieve a green build. Fix the underlying implementation.
