import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRegistryCandidates } from '../src/utils/registry.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('registry ranking', () => {
  it('ranks deterministically and truncates to top 3', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'agentconfig-registry-'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const payload = {
          servers: [
            {
              server: {
                name: 'acme-mcp',
                packages: [
                  { identifier: 'acme-mcp', transport: { type: 'stdio' }, environmentVariables: [] },
                  { identifier: 'acme-tools', transport: { type: 'stdio' }, environmentVariables: [] },
                ],
              },
            },
            {
              server: {
                name: 'acme-http',
                packages: [{ identifier: '@acme/http', transport: { type: 'http' }, environmentVariables: [] }],
              },
            },
            {
              server: {
                name: 'other',
                packages: [{ identifier: 'other', transport: { type: 'sse' }, environmentVariables: [] }],
              },
            },
            {
              server: {
                name: 'low',
                packages: [{ identifier: 'low', transport: { type: 'stdio' }, environmentVariables: [] }],
              },
            },
          ],
        };
        return new Response(JSON.stringify(payload), { status: 200 });
      }),
    );

    const result = await fetchRegistryCandidates(['acme'], { root, limitPerDependency: 3 });
    expect(result.candidates).toHaveLength(3);
    expect(result.candidates[0]?.score).toBeGreaterThanOrEqual(result.candidates[1]?.score ?? 0);
    expect(result.candidates[1]?.score).toBeGreaterThanOrEqual(result.candidates[2]?.score ?? 0);
    expect(result.candidates[0]?.score).toBe(0.9);
  });

  it('applies secret env var penalty', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'agentconfig-registry-'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const payload = {
          servers: [
            {
              server: {
                name: 'acme-mcp',
                packages: [
                  {
                    identifier: 'acme-mcp',
                    transport: { type: 'stdio' },
                    environmentVariables: [{ name: 'TOKEN', isSecret: true }],
                  },
                ],
              },
            },
          ],
        };
        return new Response(JSON.stringify(payload), { status: 200 });
      }),
    );

    const result = await fetchRegistryCandidates(['acme'], { root, limitPerDependency: 3 });
    expect(result.candidates[0]?.score).toBeLessThan(0.9);
    expect(result.candidates[0]?.reasons.join(' ')).toContain('penalty');
  });
});
