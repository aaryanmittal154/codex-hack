import path from 'node:path';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAutopilot } from '../src/commands/autopilot.js';
import { EXIT_CODES } from '../src/types/exit-codes.js';
import { fileExists } from '../src/utils/fs.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function makeRepo(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'agentconfig-autopilot-'));
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify(
      {
        name: 'autopilot-test',
        version: '0.0.0',
        dependencies: { pg: '^8.0.0' },
      },
      null,
      2,
    ),
    'utf8',
  );
  await writeFile(path.join(root, 'src', 'index.ts'), 'export const x = 1;\n', 'utf8');
  return root;
}

describe('autopilot command', () => {
  it('preflight-only emits schemaVersion and does not write files', async () => {
    const root = await makeRepo();
    const home = await mkdtemp(path.join(tmpdir(), 'agentconfig-codex-home-'));
    process.env.CODEX_HOME = home;

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ servers: [] }), { status: 200 })),
    );
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const code = await runAutopilot(root, {
      format: 'json',
      verbose: false,
      enrich: false,
      force: false,
      mode: 'full',
      threadScope: 'workspace',
      mcpTarget: 'both',
      preflightOnly: true,
      rollbackOnFailure: false,
      maxSuggestions: 10,
      minConfidence: undefined,
      includeBodyFallback: true,
      threadsLimit: 200,
      appServerTimeoutMs: 200,
      skillLayout: 'codex',
      skillBundle: 'recommended',
      withAgentsMetadata: true,
    });

    expect(code).toBe(EXIT_CODES.PARTIAL_SUCCESS);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as { schemaVersion?: string; summary?: string };
    expect(payload.schemaVersion).toBe('autopilot.v1');
    expect(typeof payload.summary).toBe('string');
    expect(payload.summary?.length).toBeGreaterThan(20);
    expect(await fileExists(path.join(root, '.mcp.json'))).toBe(false);
  });

  it('rolls back applied changes when exec fails with rollback enabled', async () => {
    const root = await makeRepo();
    const home = await mkdtemp(path.join(tmpdir(), 'agentconfig-codex-home-'));
    process.env.CODEX_HOME = home;
    await mkdir(path.join(home, 'archived_sessions'), { recursive: true });
    await writeFile(
      path.join(home, 'archived_sessions', 'thread-1.jsonl'),
      `${JSON.stringify({ timestamp: new Date().toISOString(), type: 'session_meta', payload: { id: 't1', cwd: root } })}\n`,
      'utf8',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ servers: [] }), { status: 200 })),
    );

    const code = await runAutopilot(root, {
      format: 'json',
      verbose: false,
      enrich: false,
      force: false,
      mode: 'full',
      threadScope: 'workspace',
      mcpTarget: 'both',
      preflightOnly: false,
      exec: 'exit 2',
      rollbackOnFailure: true,
      maxSuggestions: 10,
      minConfidence: undefined,
      includeBodyFallback: true,
      threadsLimit: 200,
      appServerTimeoutMs: 200,
      skillLayout: 'codex',
      skillBundle: 'minimal',
      withAgentsMetadata: true,
    });

    expect(code).toBe(EXIT_CODES.RUNTIME_ERROR);
    expect(await fileExists(path.join(root, '.mcp.json'))).toBe(false);
    expect(await fileExists(path.join(home, 'config.toml'))).toBe(false);
  });
});
