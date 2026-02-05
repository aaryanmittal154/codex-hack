# AGENTS.md

Baseline standard: 2026-02-05

## Project overview
TypeScript-based Node project managed with npm. Entry point is src/index.ts executed via tsx for development. The repo is strongly TypeScript-oriented with minimal JS and config/markdown files. No specific web or backend framework is indicated; it appears to be a tooling, script, or library-style project.

## Commands
- Install: `npm install`
- Dev: `npm run dev`
- Test: `npm run test`
- Single test: `pnpm test --run src/path/to/file.test.ts`
- Lint + typecheck: TODO
- Fix lint: TODO
- Build: `npm run build`

## Tech stack
TypeScript 86%, Markdown 7%, JavaScript 4%, JSON 2%, YAML 1%

## Code style
- Use modern TypeScript with strong typing; avoid using any unless necessary and justified.
- Prefer ES module syntax (import/export) consistently across the codebase.
- Keep src/index.ts as a clean entry point that wires together internal modules rather than containing complex logic itself.
- Organize code into small, single-responsibility modules under src/, grouping related functionality by domain or feature.
- Write pure functions where possible and keep side effects (I/O, process, logging) at the boundaries.
- Use async/await for asynchronous flows; avoid mixing callbacks and promises.
- Include JSDoc or TSDoc comments for public functions, exported types, and modules that form the external API.
- Keep configuration (paths, env vars, constants) separated from business logic in dedicated config or constants modules.

## Architecture
- Single-package Node project using npm, with TypeScript as the primary implementation language.
- src/index.ts serves as the main executable entry point for the application or CLI, started via tsx in development.
- Build output is produced by tsc using tsconfig.build.json, enabling a clear separation between source and build artifacts.
- Type checking is enforced via a dedicated typecheck script (tsc --noEmit) to keep type validation distinct from building.
- Testing is handled by Vitest, with separate scripts for one-off runs and watch mode to support TDD and CI workflows.
- No explicit framework implies a framework-agnostic architecture, likely focused on core Node APIs or small utilities rather than a large opinionated stack.

## Codex app threads
- Treat Codex chat threads as decision artifacts for non-trivial changes.
- Capture thread title/URL, decisions, touched files, and validation runs.
- Use `docs/codex-thread-ledger.md` as the canonical decision log.
