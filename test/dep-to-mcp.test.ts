import { describe, expect, it } from 'vitest';
import { detectMcpServersFromCodebase } from '../src/mappings/dep-to-mcp.js';

describe('dep-to-mcp mapping', () => {
  it('matches dependency servers', () => {
    const result = detectMcpServersFromCodebase({
      root: '/repo',
      dependencies: ['pg', 'other'],
      files: [],
    });

    expect(result.matched.some((m) => m.name === 'postgres')).toBe(true);
    expect(result.unmatchedDependencies).toContain('other');
  });

  it('matches file pattern servers', () => {
    const result = detectMcpServersFromCodebase({
      root: '/repo',
      dependencies: [],
      files: ['/repo/.github/workflows/ci.yml'],
    });

    expect(result.matched.some((m) => m.name === 'github')).toBe(true);
  });

  it('returns empty for no matches', () => {
    const result = detectMcpServersFromCodebase({
      root: '/repo',
      dependencies: ['unknown-dep'],
      files: ['/repo/README.md'],
    });

    expect(result.matched).toHaveLength(0);
    expect(result.unmatchedDependencies).toEqual(['unknown-dep']);
  });
});
