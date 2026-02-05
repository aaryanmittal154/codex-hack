# agentconfig

Codex-first CLI that analyzes a codebase and generates:

- `.mcp.json`
- `AGENTS.md`
- `.codex/skills/*` (or `.agents/skills`, `.claude/skills` via `--skill-layout`)

## Development

```bash
npm install
npm run dev -- init . --dry-run
npm run test
npm run build
```

## Commands

- `agentconfig init [path]`
- `agentconfig mcp [path]`
- `agentconfig agents [path]`
- `agentconfig skills [path]`
- `agentconfig doctor [path]`
- `agentconfig automations [path]`
- `agentconfig autopilot [path]`

Global options:

- `--dry-run`
- `--force`
- `--enrich`
- `--format text|json`
- `--verbose`
- `--skill-layout codex|agents|claude|dual`
- `--skill-bundle minimal|recommended|full`
- `--with-agents-metadata` / `--without-agents-metadata`

Automation command options:

- `--apply`
- `--max-suggestions <n>`
- `--min-confidence <0..1>`
- `--include-body-fallback` / `--no-include-body-fallback`
- `--threads-limit <n>`
- `--data-source local|app-server|hybrid`
- `--app-server-timeout-ms <n>`

Autopilot command options:

- `--mode full|guarded|assist`
- `--enrich` / `--no-enrich`
- `--thread-scope workspace|all|team`
- `--mcp-target repo|codex|both`
- `--preflight-only`
- `--exec "<cmd>"`
- `--rollback-on-failure`
- `--max-suggestions <n>`
- `--min-confidence <0..1>`
- `--include-body-fallback` / `--no-include-body-fallback`
- `--threads-limit <n>`
- `--app-server-timeout-ms <n>`
- `--skill-layout codex|agents|claude|dual`
- `--skill-bundle minimal|recommended|full`
# codex-hack
