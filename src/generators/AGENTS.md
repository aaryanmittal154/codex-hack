# AGENTS.md

Scope: `src/generators/`

## Responsibilities
- Render content for generated artifacts:
- `agents-md.ts` -> `AGENTS.md`
- `mcp-config.ts` -> `.mcp.json`
- `skills-writer.ts` -> skill files, references, and optional metadata

## Design Contracts
- Output must be deterministic and stable across runs.
- Keep serialization sorted where ordering matters.
- Keep render functions pure relative to input `AnalysisResult` whenever possible.
- Enforce frontmatter constraints for generated skills.

## Change Discipline
- Any section order/content change in generated docs requires snapshot updates.
- Avoid introducing absolute machine-specific paths in generated outputs.
- Keep defaults explicit (`TODO` placeholders preferred over speculative values).

## Required Tests
- `npm run test -- test/generators.test.ts test/snapshots.test.ts`
