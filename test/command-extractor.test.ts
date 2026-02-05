import { describe, expect, it } from 'vitest';
import { extractCommands } from '../src/analyzers/command-extractor.js';

describe('command extractor', () => {
  it('prefers package scripts and normalizes runner commands', async () => {
    const result = await extractCommands({
      root: process.cwd(),
      scripts: {
        dev: 'vite',
        test: 'vitest run',
        build: 'vite build',
        check: 'tsc --noEmit',
      },
      packageManager: 'pnpm',
      frameworkHints: [
        {
          name: 'next',
          devCommand: 'next dev',
          buildCommand: 'next build',
        },
      ],
    });

    expect(result.dev?.command).toBe('pnpm dev');
    expect(result.build?.command).toBe('pnpm build');
    expect(result.test?.command).toBe('pnpm test');
    expect(result.singleTest?.command).toContain('src/path/to/file.test.ts');
    expect(result.lintTypecheck?.command).toBe('pnpm check');
  });

  it('uses framework defaults when scripts are missing', async () => {
    const result = await extractCommands({
      root: process.cwd(),
      scripts: {},
      packageManager: 'pnpm',
      frameworkHints: [
        {
          name: 'next',
          devCommand: 'next dev',
          buildCommand: 'next build',
        },
      ],
    });

    expect(result.dev?.origin).toBe('framework-default');
    expect(result.dev?.command).toBe('next dev');
    expect(result.build?.command).toBe('next build');
  });
});
