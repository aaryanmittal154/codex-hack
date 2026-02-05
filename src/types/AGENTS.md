# AGENTS.md

Scope: `src/types/`

## Responsibilities
- Define canonical contracts shared by analyzers, generators, commands, and tests.

## Change Policy
- Treat exported type shape changes as potentially breaking.
- If changing `AnalysisResult`, `RunResult`, `CliOptions`, or config types, update all impacted modules in one patch.
- If changing `AnalysisResult`, `RunResult`, `CliOptions`, or config types, update snapshots/tests that encode structural expectations.
- If changing `AnalysisResult`, `RunResult`, `CliOptions`, or config types, document behavior impact in the Codex thread ledger.

## Rules
- Prefer precise unions over loosely typed string/object combos.
- Keep optionality intentional; avoid optional fields that are actually required.

## Required Validation
- `npm run typecheck`
- `npm run test`
