import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectMonorepo, detectPackageManager } from '../src/analyzers/structure-analyzer.js';

const fixtures = path.resolve('test/fixtures');

describe('structure analyzer', () => {
  it('detects monorepo from workspace markers', async () => {
    const isMonorepo = await detectMonorepo(path.join(fixtures, 'mono'));
    expect(isMonorepo).toBe(true);
  });

  it('detects package manager from lockfile fallback', async () => {
    const pm = await detectPackageManager(path.join(fixtures, 'single-ts'));
    expect(pm).toBe('pnpm');
  });
});
