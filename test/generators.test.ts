import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateAgentDocs, generateAgentsMd } from '../src/generators/agents-md.js';
import { generateSkills } from '../src/generators/skills-writer.js';
import { validateSkillContent } from '../src/utils/skill.js';
import type { AnalysisResult } from '../src/types/models.js';

const baseAnalysis: AnalysisResult = {
  repo: {
    root: path.resolve('test/fixtures/single-ts'),
    projectName: 'single-ts',
    monorepo: false,
    packageManager: 'pnpm',
  },
  techs: [
    { name: 'TypeScript', version: '5.0.0' },
    { name: 'Vite', version: '5.0.0' },
  ],
  languages: { TypeScript: 0.9, JavaScript: 0.1 },
  frameworks: [{ name: 'vite', devCommand: 'vite', buildCommand: 'vite build' }],
  commands: {
    install: { command: 'pnpm install', origin: 'package.json' },
    dev: { command: 'pnpm dev', origin: 'package.json' },
    test: { command: 'pnpm test', origin: 'package.json' },
    singleTest: { command: 'pnpm test --run src/path/to/file.test.ts', origin: 'package.json' },
    lintTypecheck: { command: 'pnpm check', origin: 'package.json' },
    lintFix: { command: 'pnpm check:fix', origin: 'package.json' },
    build: { command: 'pnpm build', origin: 'package.json' },
    rawScripts: {
      dev: 'vite',
      test: 'vitest run',
      build: 'vite build',
      check: 'tsc --noEmit',
    },
    makeTargets: [],
    justTargets: [],
  },
  dependencies: ['pg', 'vite'],
  detectedFiles: [
    path.resolve('test/fixtures/single-ts/src/index.ts'),
    path.resolve('test/fixtures/single-ts/test/example.test.ts'),
  ],
  mcpMatches: [],
  unmatchedDependencies: [],
  registrySuggestions: [],
  registryCandidates: [],
  registryWarnings: [],
};

describe('agents generator', () => {
  it('produces required section order and codex thread guidance', () => {
    const content = generateAgentsMd(baseAnalysis, null);

    expect(content.indexOf('## Project overview')).toBeLessThan(content.indexOf('## Commands'));
    expect(content.indexOf('## Commands')).toBeLessThan(content.indexOf('## Tech stack'));
    expect(content).toContain('## Codex app threads');
    expect(content).toContain('docs/codex-thread-ledger.md');
  });

  it('produces multi-file agents docs for major directories', () => {
    const docs = generateAgentDocs(baseAnalysis, null);
    const paths = docs.map((doc) => doc.path);

    expect(paths).toContain('AGENTS.md');
    expect(paths).toContain('src/AGENTS.md');
    expect(paths).toContain('test/AGENTS.md');
    expect(paths).toContain('docs/codex-thread-ledger.md');
  });
});

describe('skills generator', () => {
  it('creates valid skill frontmatter and references', async () => {
    const files = await generateSkills(baseAnalysis, null, {
      layout: 'codex',
      bundle: 'recommended',
      withAgentsMetadata: true,
    });
    const skill = files.find((file) => file.path.endsWith('single-ts/SKILL.md'));
    const conventions = files.find((file) => file.path.endsWith('project-conventions/SKILL.md'));
    const metadata = files.find((file) => file.path.endsWith('project-conventions/agents/openai.yaml'));

    expect(skill?.content.startsWith('---\nname: single-ts')).toBe(true);
    expect(conventions?.content).toContain('name: project-conventions');
    expect(files.some((file) => file.path.endsWith('references/tech-stack.md'))).toBe(true);
    expect(metadata?.content).toContain('interface:');
    expect(validateSkillContent(String(skill?.content))).toHaveLength(0);
  });

  it('supports dual layout and minimal bundle', async () => {
    const files = await generateSkills(baseAnalysis, null, {
      layout: 'dual',
      bundle: 'minimal',
      withAgentsMetadata: false,
    });

    expect(files.some((file) => file.path.startsWith(path.join('.codex', 'skills')))).toBe(true);
    expect(files.some((file) => file.path.startsWith(path.join('.agents', 'skills')))).toBe(true);
    expect(files.some((file) => file.path.includes('agentconfig-registry-triage'))).toBe(false);
    expect(files.some((file) => file.path.endsWith('agents/openai.yaml'))).toBe(false);
  });
});
