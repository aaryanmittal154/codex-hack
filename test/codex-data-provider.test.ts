import path from 'node:path';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadAutomationData } from '../src/utils/codex-data-provider.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete process.env.CODEX_HOME;
});

describe('codex data provider', () => {
  it('uses app-server threads in hybrid mode when available', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'agentconfig-provider-home-'));
    process.env.CODEX_HOME = home;

    await mkdir(path.join(home, 'automations', 'weekly-eng'), { recursive: true });
    await writeFile(
      path.join(home, 'automations', 'weekly-eng', 'automation.toml'),
      [
        'name = "Weekly Engineering Summary"',
        'prompt = "Summarize weekly work"',
        'status = "ACTIVE"',
        'rrule = "FREQ=WEEKLY;BYDAY=FR;BYHOUR=10;BYMINUTE=0"',
        'cwds = ["/repo"]',
        '',
      ].join('\n'),
      'utf8',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string };
        if (body.name === 'thread/list') {
          return new Response(
            JSON.stringify({ result: { threads: [{ id: 'app-1', title: 'CI thread', updated_at: Date.now() }] } }),
            { status: 200 },
          );
        }
        if (body.name === 'thread/read') {
          return new Response(
            JSON.stringify({
              result: {
                thread: {
                  id: 'app-1',
                  title: 'CI thread',
                  updated_at: Date.now(),
                  created_at: Date.now(),
                  turns: [{ role: 'user', text: 'please check ci failures' }],
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    const loaded = await loadAutomationData({ source: 'hybrid', threadsLimit: 10, appServerTimeoutMs: 500 });
    expect(loaded.sourceBreakdown.threads).toBe('app-server');
    expect(loaded.fallbackUsed).toBe(false);
    expect(loaded.threadSignals[0]?.source).toBe('app_server');
  });

  it('falls back to local threads in hybrid mode when app-server is unavailable', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'agentconfig-provider-home-fallback-'));
    process.env.CODEX_HOME = home;

    await mkdir(path.join(home, 'archived_sessions'), { recursive: true });
    await writeFile(
      path.join(home, 'archived_sessions', 'rollout-1.jsonl'),
      JSON.stringify({
        timestamp: new Date().toISOString(),
        type: 'session_meta',
        payload: { id: 'local-1', cwd: '/repo' },
      }),
      'utf8',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('unavailable');
      }),
    );

    const loaded = await loadAutomationData({ source: 'hybrid', threadsLimit: 10, appServerTimeoutMs: 100 });
    expect(loaded.fallbackUsed).toBe(true);
    expect(loaded.sourceBreakdown.threads).toBe('local');
    expect(loaded.threadSignals.length).toBeGreaterThan(0);
    expect(loaded.warnings.some((warning) => warning.includes('fallback:threads_local'))).toBe(true);
  });
});
