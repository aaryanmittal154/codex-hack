# AGENTS.md

Scope: `src/utils/`

## Responsibilities
- Shared I/O and filesystem planning (`fs.ts`)
- Output shaping and rendering (`logger.ts`, `json.ts`)
- Registry candidate fetching/scoring/cache (`registry.ts`)
- Skill/frontmatter validation and recommendations (`skill.ts`)
- Optional OpenAI enrichment (`enrichment.ts`)

## Critical Contracts
- `fs.applyPlans` must preserve dry-run, force, interactive, and conflict semantics.
- `registry.ts` must remain resilient to network failures and preserve scoring determinism.
- `logger.outputRunResult` JSON payload keys are backward-compatibility surface area.
- `skill` frontmatter validation limits are policy; changes require tests and migration notes.

## Security/Resilience
- Never log secret values.
- Timeouts and retries must remain bounded.
- Cache reads must fail safely and not crash command execution.

## Required Tests
- `npm run test -- test/registry.test.ts test/registry-cache.test.ts test/integration.test.ts`
