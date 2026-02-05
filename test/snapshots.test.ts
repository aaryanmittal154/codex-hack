import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeCodebase } from '../src/analyzers/index.js';
import { generateMcpConfig, renderRegistrySuggestionLines } from '../src/generators/mcp-config.js';
import { generateAgentDocs, generateAgentsMd } from '../src/generators/agents-md.js';
import { generateSkills } from '../src/generators/skills-writer.js';

const fixturesRoot = path.resolve('test/fixtures');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('snapshot outputs', () => {
  it('single-ts outputs are stable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify({ servers: [] }), { status: 200 });
      }),
    );
    const analysis = await analyzeCodebase(path.join(fixturesRoot, 'single-ts'));
    const mcp = generateMcpConfig(analysis);
    const agents = generateAgentsMd(analysis, null);
    const agentDocs = generateAgentDocs(analysis, null);
    const skills = await generateSkills(analysis, null, {
      layout: 'codex',
      bundle: 'recommended',
      withAgentsMetadata: true,
    });

    expect(mcp).toMatchSnapshot('single-ts-mcp');
    expect(agents).toMatchSnapshot('single-ts-agents');
    expect(agentDocs.map((doc) => doc.path)).toMatchSnapshot('single-ts-agent-doc-paths');
    expect(skills.map((s) => ({ path: s.path, content: s.content.slice(0, 400) }))).toMatchSnapshot(
      'single-ts-skills',
    );
  });

  it('skills layout matrix is stable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify({ servers: [] }), { status: 200 });
      }),
    );
    const analysis = await analyzeCodebase(path.join(fixturesRoot, 'single-ts'));
    const layouts = ['codex', 'agents', 'claude', 'dual'] as const;
    for (const layout of layouts) {
      const skills = await generateSkills(analysis, null, {
        layout,
        bundle: 'minimal',
        withAgentsMetadata: false,
      });
      expect(skills.map((item) => item.path).sort()).toMatchSnapshot(`single-ts-layout-${layout}`);
    }
  });

  it('mono outputs are stable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify({ servers: [] }), { status: 200 });
      }),
    );
    const analysis = await analyzeCodebase(path.join(fixturesRoot, 'mono'));
    const agents = generateAgentsMd(analysis, null);
    expect(agents).toMatchSnapshot('mono-agents');
  });

  it('hybrid outputs are stable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(JSON.stringify({ servers: [] }), { status: 200 });
      }),
    );
    const analysis = await analyzeCodebase(path.join(fixturesRoot, 'hybrid-py-js'));
    const mcp = generateMcpConfig(analysis);
    expect(mcp).toMatchSnapshot('hybrid-mcp');
  });

  it('registry candidates snapshots include scoring and reasons', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const payload = {
          servers: [
            {
              server: {
                name: 'acme',
                packages: [{ identifier: 'acme-mcp', transport: { type: 'stdio' }, environmentVariables: [] }],
              },
            },
            {
              server: {
                name: 'acme-http',
                remotes: [{ type: 'streamable-http', url: 'https://example.com/mcp' }],
              },
            },
          ],
        };
        return new Response(JSON.stringify(payload), { status: 200 });
      }),
    );

    const analysis = await analyzeCodebase(path.join(fixturesRoot, 'single-ts'));
    const lines = renderRegistrySuggestionLines(analysis);
    expect(lines).toMatchSnapshot('single-ts-registry-suggestions');
  });
});
