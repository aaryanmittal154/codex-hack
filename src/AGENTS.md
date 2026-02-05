# AGENTS.md

Scope: `src/`

## Mission
Implement runtime logic with strict typing and deterministic behavior.

## Contracts
- Keep modules focused and composable.
- Keep side effects near command orchestration and utility boundaries.
- Preserve output stability for generated artifacts.

## Validation
- Run `npm run test` for behavior changes.
- Run `npm run typecheck` when changing shared contracts.

## Codex Threads
- Link implementation decisions to a Codex app thread in `docs/codex-thread-ledger.md`.
