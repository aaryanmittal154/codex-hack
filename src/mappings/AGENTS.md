# AGENTS.md

Scope: `src/mappings/`

## Responsibilities
- Maintain deterministic mapping from known dependencies and file patterns to MCP server configs.

## Rules
- New map entries must be explicit and reviewable.
- Preserve deduplication by server name.
- Keep unmatched dependency behavior intact for registry fallback.
- Do not perform network or filesystem access in mapping modules.

## Quality Bar
- Include env var requirements only when truly required.
- Prefer stable, portable command forms for stdio servers.
- Ensure mapping changes do not shadow existing server names unexpectedly.

## Required Tests
- `npm run test -- test/dep-to-mcp.test.ts`
- If mapping affects generation behavior: `npm run test -- test/snapshots.test.ts`
