# AGENTS.md

Scope: `test/`

## Mission
Protect command contracts, generator determinism, and integration behavior.

## Rules
- Keep tests deterministic and focused on externally observable behavior.
- Update snapshots only when behavior changes are intentional.
- Prefer minimal fixtures and explicit assertions.

## Codex Threads
- Record why each snapshot or fixture update was necessary in `docs/codex-thread-ledger.md`.
