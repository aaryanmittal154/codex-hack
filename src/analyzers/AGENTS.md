# AGENTS.md

Scope: `src/analyzers/`

## Responsibilities
- Parse manifests and scripts.
- Detect frameworks and language breakdown.
- Detect monorepo/package manager signals.
- Assemble `AnalysisResult` used by generators and commands.

## Design Contracts
- Analyzer output must be deterministic for the same input tree.
- External dependency failures must degrade gracefully (fallbacks, not crashes).
- Avoid mixing rendering concerns into analyzers.
- Keep heavy work batched with `Promise.all` where safe.

## Current File Intent
- `manifest-parser.ts`: package.json dependency/script extraction.
- `framework-detector.ts`: framework hints from deps + `@vercel/frameworks`.
- `command-extractor.ts`: install/dev/test/lint/build command inference.
- `structure-analyzer.ts`: package manager, monorepo, language detection.
- `stack-detector.ts`: optional tech stack enrichment from `@specfy/stack-analyser`.
- `index.ts`: orchestrates full analysis flow.

## Risk Checklist
- Did command inference change `singleTest` behavior?
- Did fallback behavior change when optional imports fail?
- Did file traversal exclusions change output cardinality/order?

## Required Tests
- `npm run test -- test/command-extractor.test.ts test/structure-analyzer.test.ts test/snapshots.test.ts`
