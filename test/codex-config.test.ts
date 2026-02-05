import { describe, expect, it } from 'vitest';
import { generateCodexConfigResult } from '../src/generators/codex-config.js';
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
    unmatchedDependencies: [],
    registrySuggestions: [],
    registryCandidates: [],
    registryWarnings: [],
  };
}

describe('codex config generation', () => {
  it('preserves unrelated sections and updates mcp servers', () => {
    const existing = [
      'approval_policy = "never"',
      '',
      '[sandbox]',
      'mode = "workspace-write"',
      '',
      '[mcp_servers.legacy]',
      'command = "npx"',
      'args = ["-y", "legacy"]',
      '',
    ].join('\n');

    const result = generateCodexConfigResult({
      existingToml: existing,
      analysis: baseAnalysis(),
    });

    expect(result.content).toContain('approval_policy = "never"');
    expect(result.content).toContain('[sandbox]');
    expect(result.content).toContain('[mcp_servers.postgres]');
    expect(result.driftDetected).toBe(true);
  });
});
