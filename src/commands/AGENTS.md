# AGENTS.md

Scope: `src/commands/`

## Responsibilities
- Define behavior for `init`, `mcp`, `agents`, `skills`, and `doctor`.
- Route options into `runGeneration` and enforce exit-code semantics.
- Keep command handlers thin; move shared logic to `run-generation.ts`.

## Contract Guarantees
- `init` includes `mcp + agents + skills`.
- `mcp`, `agents`, and `skills` only generate their own targets.
- `doctor` reports environment/target health without mutating project files.
- Non-interactive conflicts must return write conflict exit code behavior.
- Partial success must remain explicit when warnings/skips occur.

## Safety Rules
- Do not embed ad-hoc filesystem writes in individual command files.
- Preserve `CliOptions` normalization assumptions.
- Keep output format handling centralized and backward compatible.

## Required Tests
- `npm run test -- test/integration.test.ts`
