import { describe, expect, it } from 'vitest';
import { generateMcpConfigResult } from '../src/generators/mcp-config.js';
import type { AnalysisResult } from '../src/types/models.js';

function baseAnalysis(): AnalysisResult {
  return {
    repo: {
      root: '/tmp/repo',
      projectName: 'repo',
      monorepo: false,
      packageManager: 'pnpm',
    },
    techs: [],
    languages: {},
    frameworks: [],
    commands: {
      rawScripts: {},
      makeTargets: [],
      justTargets: [],
    },
    dependencies: [],
    detectedFiles: [],
    mcpMatches: [
      {
        name: 'postgres',
        config: { type: 'stdio', command: 'npx', args: ['-y', '@bytebase/dbhub'] },
        source: 'dependency',
        matchedBy: 'pg',
      },
    ],
    unmatchedDependencies: ['acme'],
    registrySuggestions: [],
    registryCandidates: [],
    registryWarnings: [],
  };
}

describe('mcp config generation', () => {
  it('keeps static mapping and auto-adds high-confidence registry match', () => {
    const analysis = baseAnalysis();
    analysis.registryCandidates = [
      {
        dependency: 'acme',
        serverName: 'acme',
        packageIdentifier: 'acme-mcp',
        transport: 'stdio',
        environmentVariables: [],
        score: 0.9,
        reasons: ['package identifier matches dependency', 'server name overlaps dependency'],
        config: { type: 'stdio', command: 'npx', args: ['-y', 'acme-mcp'] },
      },
    ];

    const result = generateMcpConfigResult(analysis);
    expect(result.content).toContain('"postgres"');
    expect(result.content).toContain('"acme"');
    expect(result.autoAddedRegistryServers).toHaveLength(1);
  });

  it('does not auto-add below threshold', () => {
    const analysis = baseAnalysis();
    analysis.registryCandidates = [
      {
        dependency: 'acme',
        serverName: 'acme',
        packageIdentifier: 'acme-mcp',
        transport: 'stdio',
        environmentVariables: [],
        score: 0.84,
        reasons: [],
        config: { type: 'stdio', command: 'npx', args: ['-y', 'acme-mcp'] },
      },
    ];

    const result = generateMcpConfigResult(analysis);
    expect(result.content).not.toContain('"acme"');
    expect(result.autoAddedRegistryServers).toHaveLength(0);
  });

  it('warns and skips on name collision', () => {
    const analysis = baseAnalysis();
    analysis.registryCandidates = [
      {
        dependency: 'postgres',
        serverName: 'postgres',
        packageIdentifier: 'postgres-extra',
        transport: 'stdio',
        environmentVariables: [],
        score: 0.95,
        reasons: ['package identifier matches dependency', 'server name overlaps dependency'],
        config: { type: 'stdio', command: 'npx', args: ['-y', 'postgres-extra'] },
      },
    ];

    const result = generateMcpConfigResult(analysis);
    expect(result.autoAddedRegistryServers).toHaveLength(0);
    expect(result.warnings.some((warning) => warning.includes('already exists'))).toBe(true);
  });

  it('auto-adds generic dependency candidate when evidence is strong', () => {
    const analysis = baseAnalysis();
    analysis.registryCandidates = [
      {
        dependency: 'openai',
        serverName: 'openai-tools',
        packageIdentifier: 'openai-tools',
        transport: 'stdio',
        environmentVariables: [],
        score: 0.9,
        reasons: ['package identifier matches dependency', 'server name overlaps dependency'],
        config: { type: 'stdio', command: 'npx', args: ['-y', 'openai-tools'] },
      },
    ];

    const result = generateMcpConfigResult(analysis);
    expect(result.content).toContain('"openai-tools"');
    expect(result.autoAddedRegistryServers).toHaveLength(1);
  });
});
