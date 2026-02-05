import path from 'node:path';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runInit } from '../src/commands/init.js';
import { runAutomations } from '../src/commands/automations.js';
import { applyPlans, toPlan } from '../src/utils/fs.js';
import { EXIT_CODES } from '../src/types/exit-codes.js';

const fixturesRoot = path.resolve('test/fixtures');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('integration behavior', () => {
  it('init dry-run is deterministic and succeeds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify({ servers: [] }), { status: 200 });
      }),
    );

    const code = await runInit(path.join(fixturesRoot, 'single-ts'), {
      dryRun: true,
      force: false,
      enrich: false,
      format: 'json',
      verbose: false,
      skillLayout: 'codex',
      skillBundle: 'recommended',
      withAgentsMetadata: true,
    });

    expect(code).toBe(EXIT_CODES.SUCCESS);
  });

  it('non-interactive conflict returns conflict via planner', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'agentconfig-test-'));
    const target = path.join(dir, 'AGENTS.md');
    await writeFile(target, 'old', 'utf8');

    const result = await applyPlans([toPlan(target, true, 'new-content')], {
      dryRun: false,
      force: false,
      isInteractive: false,
    });

    expect(result.conflict).toBe(true);
    expect(result.skipped).toHaveLength(1);
  });

  it('force overwrite applies change', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'agentconfig-test-'));
    const target = path.join(dir, 'AGENTS.md');
    await writeFile(target, 'old', 'utf8');

    const result = await applyPlans([toPlan(target, true, 'new-content')], {
      dryRun: false,
      force: true,
      isInteractive: false,
    });

    expect(result.conflict).toBe(false);
    expect(result.applied[0]?.action).toBe('overwrite');
  });

  it('registry offline is non-fatal and returns partial success', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'agentconfig-offline-project-'));
    await mkdir(path.join(dir, 'src'), { recursive: true });
    await writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify(
        {
          name: 'offline-project',
          version: '0.0.0',
          dependencies: {
            imaginarydep: '1.0.0',
          },
        },
        null,
        2,
      ),
      'utf8',
    );
    await writeFile(path.join(dir, 'src', 'index.ts'), 'export const x = 1;\n', 'utf8');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: unknown) => {
        throw new Error('offline');
      }),
    );
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const code = await runInit(dir, {
      dryRun: true,
      force: false,
      enrich: false,
      format: 'json',
      verbose: false,
      skillLayout: 'codex',
      skillBundle: 'recommended',
      withAgentsMetadata: true,
    });

    expect(code).toBe(EXIT_CODES.PARTIAL_SUCCESS);
    const output = logSpy.mock.calls.map((call) => String(call[0])).join('\n');
    expect(output).toContain('Registry lookup failed');
  });

  it('auto-adds high-confidence registry candidate and surfaces json fields', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'agentconfig-project-'));
    await mkdir(path.join(dir, 'src'), { recursive: true });
    await writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify(
        {
          name: 'temp-project',
          version: '0.0.0',
          dependencies: {
            acme: '1.0.0',
          },
        },
        null,
        2,
      ),
      'utf8',
    );
    await writeFile(path.join(dir, 'src', 'index.ts'), 'export const x = 1;\n', 'utf8');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (!url.includes('/v0/servers')) {
          return new Response(JSON.stringify({}), { status: 200 });
        }

        const payload = {
          servers: [
            {
              server: {
                name: 'acme',
                packages: [{ identifier: 'acme-mcp', transport: { type: 'stdio' }, environmentVariables: [] }],
              },
            },
          ],
        };
        return new Response(JSON.stringify(payload), { status: 200 });
      }),
    );
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const code = await runInit(dir, {
      dryRun: true,
      force: false,
      enrich: false,
      format: 'json',
      verbose: false,
      skillLayout: 'codex',
      skillBundle: 'recommended',
      withAgentsMetadata: true,
    });

    expect(code).toBe(EXIT_CODES.SUCCESS);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as {
      autoAddedRegistryServers?: string[];
      registryCandidates?: unknown[];
      registryWarnings?: string[];
      plans?: Array<{ filePath: string }>;
    };

    expect(payload.autoAddedRegistryServers?.some((line) => line.includes('acme'))).toBe(true);
    expect(payload.registryCandidates?.length).toBeGreaterThan(0);
    expect(Array.isArray(payload.registryWarnings)).toBe(true);
    expect(payload.plans?.some((plan) => plan.filePath.endsWith('.mcp.json'))).toBe(true);
  });

  it('automations suggest mode succeeds with deterministic json output shape', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'agentconfig-codex-home-'));
    process.env.CODEX_HOME = home;
    await mkdir(path.join(home, 'archived_sessions'), { recursive: true });
    await writeFile(
      path.join(home, 'archived_sessions', 'rollout-1.jsonl'),
      JSON.stringify({
        timestamp: new Date().toISOString(),
        type: 'session_meta',
        payload: { id: 'thread-1', cwd: '/repo' },
      }),
      'utf8',
    );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const code = await runAutomations('.', {
      format: 'json',
      verbose: false,
      force: false,
      apply: false,
      maxSuggestions: 10,
      includeBodyFallback: true,
      threadsLimit: 200,
      dataSource: 'local',
      appServerTimeoutMs: 1000,
    });

    expect(code).toBe(EXIT_CODES.PARTIAL_SUCCESS);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as {
      partial: boolean;
      warnings: string[];
      suggestions: unknown[];
      applied: unknown[];
      skipped: unknown[];
      dataSource?: string;
      fallbackUsed?: boolean;
      sourceBreakdown?: { automations: string; threads: string };
    };
    expect(payload.partial).toBe(true);
    expect(Array.isArray(payload.warnings)).toBe(true);
    expect(Array.isArray(payload.suggestions)).toBe(true);
    expect(Array.isArray(payload.applied)).toBe(true);
    expect(Array.isArray(payload.skipped)).toBe(true);
    expect(payload.dataSource).toBe('local');
    expect(payload.fallbackUsed).toBe(false);
    expect(payload.sourceBreakdown?.automations).toBe('local');
  });
});
