import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRegistryCandidates, REGISTRY_DEFAULTS } from '../src/utils/registry.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('registry cache', () => {
  it('uses fresh cache without network fetch', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'agentconfig-cache-'));
    const cachePath = path.join(root, '.agentconfig', 'registry-cache.json');
    await mkdir(path.dirname(cachePath), { recursive: true });
    const key = `1:3:acme`;
    await writeFile(
      cachePath,
      `${JSON.stringify(
        {
          version: 1,
          entries: {
            [key]: {
              fetchedAt: Date.now(),
              candidates: [
                {
                  dependency: 'acme',
                  serverName: 'acme',
                  packageIdentifier: 'acme-mcp',
                  transport: 'stdio',
                  environmentVariables: [],
                  score: 0.9,
                  reasons: ['cached'],
                  config: { type: 'stdio', command: 'npx', args: ['-y', 'acme-mcp'] },
                },
              ],
            },
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchRegistryCandidates(['acme'], { root });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.reasons).toEqual(['cached']);
  });

  it('refreshes stale cache and rewrites cache file', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'agentconfig-cache-'));
    const cachePath = path.join(root, '.agentconfig', 'registry-cache.json');
    await mkdir(path.dirname(cachePath), { recursive: true });
    const key = `1:3:acme`;
    await writeFile(
      cachePath,
      `${JSON.stringify(
        {
          version: 1,
          entries: {
            [key]: {
              fetchedAt: Date.now() - REGISTRY_DEFAULTS.cacheTtlMs - 1000,
              candidates: [],
            },
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const payload = {
          servers: [
            {
              server: {
                name: 'acme-mcp',
                packages: [{ identifier: 'acme-mcp', transport: { type: 'stdio' } }],
              },
            },
          ],
        };
        return new Response(JSON.stringify(payload), { status: 200 });
      }),
    );

    const result = await fetchRegistryCandidates(['acme'], { root });
    expect(result.candidates).toHaveLength(1);

    const cacheRaw = await readFile(cachePath, 'utf8');
    expect(cacheRaw).toContain('acme-mcp');
  });

  it('handles corrupt cache gracefully', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'agentconfig-cache-'));
    const cachePath = path.join(root, '.agentconfig', 'registry-cache.json');
    await mkdir(path.dirname(cachePath), { recursive: true });
    await writeFile(cachePath, '{invalid json', 'utf8');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify({ servers: [] }), { status: 200 });
      }),
    );

    const result = await fetchRegistryCandidates(['acme'], { root, verbose: true });
    expect(result.warnings.some((warning) => warning.includes('cache unavailable'))).toBe(true);
  });
});
