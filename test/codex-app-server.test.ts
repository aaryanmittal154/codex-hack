import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  listThreadsViaAppServer,
  readThreadViaAppServer,
  checkAppServerHealth,
  resetAppServerConfigCacheForTests,
} from '../src/utils/codex-app-server.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete process.env.CODEX_APP_SERVER_URL;
  delete process.env.CODEX_APP_SERVER_PATH;
  delete process.env.CODEX_HOME;
  resetAppServerConfigCacheForTests();
});

describe('codex app-server client', () => {
  it('normalizes thread list/read responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string };
        if (body.name === 'thread/list') {
          return new Response(
            JSON.stringify({
              result: {
                threads: [{ id: 't1', title: 'CI thread', updated_at: 100, created_at: 90 }],
              },
            }),
            { status: 200 },
          );
        }
        if (body.name === 'thread/read') {
          return new Response(
            JSON.stringify({
              result: {
                thread: {
                  id: 't1',
                  title: 'CI thread',
                  cwd: '/repo',
                  updated_at: 100,
                  created_at: 90,
                  turns: [
                    { role: 'user', text: 'please investigate CI failures' },
                    { role: 'assistant', text: 'looking at CI now' },
                  ],
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    const listed = await listThreadsViaAppServer({ limit: 5, timeoutMs: 500 });
    expect(listed.items).toHaveLength(1);
    expect(listed.warnings).toEqual([]);

    const read = await readThreadViaAppServer({ id: 't1', timeoutMs: 500 });
    expect(read.signal?.source).toBe('app_server');
    expect(read.signal?.threadId).toBe('t1');
    expect(read.signal?.archivedUserMessage).toContain('investigate');
  });

  it('maps transport failures to app-server warnings', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('connection refused');
      }),
    );

    const listed = await listThreadsViaAppServer({ limit: 2, timeoutMs: 100 });
    expect(listed.items).toEqual([]);
    expect(listed.warnings.some((warning) => warning.includes('app_server_unavailable'))).toBe(true);

    const health = await checkAppServerHealth({ timeoutMs: 100 });
    expect(health.ok).toBe(false);
    expect(health.warnings.length).toBeGreaterThan(0);
  });

  it('auto-discovers app-server URL from CODEX_HOME config.toml', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'agentconfig-app-server-config-'));
    process.env.CODEX_HOME = home;
    await writeFile(
      path.join(home, 'config.toml'),
      ['app_server_url = "http://127.0.0.1:4999"', 'app_server_path = "/tools/call"', ''].join('\n'),
      'utf8',
    );
    resetAppServerConfigCacheForTests();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown, init?: RequestInit) => {
        expect(String(url)).toContain('127.0.0.1:4999');
        const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string };
        if (body.name === 'thread/list') {
          return new Response(
            JSON.stringify({
              result: {
                threads: [{ id: 't2', title: 'Detected', updated_at: Date.now(), created_at: Date.now() - 1000 }],
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ result: {} }), { status: 200 });
      }),
    );

    const listed = await listThreadsViaAppServer({ limit: 1, timeoutMs: 500 });
    expect(listed.items).toHaveLength(1);
    expect(listed.warnings).toEqual([]);
  });
});
