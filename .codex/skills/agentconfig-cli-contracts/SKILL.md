---
name: agentconfig-cli-contracts
description: Protect command-level behavior for init, skills, mcp, agents, and doctor commands, including dry-run, force, and exit-code contracts.
---
# Agentconfig CLI Contracts

Use this skill when changing command options, outputs, or run behavior.

## Contract checks
- Preserve deterministic dry-run output shape.
- Preserve non-interactive conflict behavior and exit codes.
- Keep JSON output backward compatible unless intentionally versioned.
- Update tests and snapshots when command contracts change.

## References
- See references/cli-contracts.md for command and output expectations.
