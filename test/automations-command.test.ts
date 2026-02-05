import path from 'node:path';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAutomations } from '../src/commands/automations.js';
import * as fsUtils from '../src/utils/fs.js';
import { EXIT_CODES } from '../src/types/exit-codes.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete process.env.CODEX_HOME;
});

function setIsTTY(value: boolean): void {
  Object.defineProperty(process.stdin, 'isTTY', {
    configurable: true,
    value,
  });
}

describe('automations command', () => {
  it('returns partial success when apply is requested in non-interactive mode', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'agentconfig-auto-home-'));
    process.env.CODEX_HOME = home;

    await mkdir(path.join(home, 'archived_sessions'), { recursive: true });
    await writeFile(
      path.join(home, 'archived_sessions', 'rollout-1.jsonl'),
      [
        JSON.stringify({
          timestamp: new Date().toISOString(),
          type: 'session_meta',
          payload: { id: 'thread-1', cwd: '/repo' },
        }),
        JSON.stringify({
          timestamp: new Date().toISOString(),
          type: 'response_item',
          payload: { role: 'user', content: [{ type: 'input_text', text: 'Investigate CI failures' }] },
        }),
      ].join('\n'),
      'utf8',
    );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    setIsTTY(false);

    const code = await runAutomations('.', {
      format: 'json',
      verbose: false,
      force: false,
      apply: true,
      maxSuggestions: 10,
      includeBodyFallback: true,
      threadsLimit: 200,
      dataSource: 'local',
      appServerTimeoutMs: 1000,
    });

    expect(code).toBe(EXIT_CODES.PARTIAL_SUCCESS);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as {
      warnings: string[];
      applied: unknown[];
      suggestions: unknown[];
    };
    expect(payload.warnings.some((warning) => warning.includes('non_interactive'))).toBe(true);
    expect(payload.applied).toHaveLength(0);
    expect(payload.suggestions.length).toBeGreaterThan(0);
  });

  it('applies eligible suggestions when interactive confirmation is accepted', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'agentconfig-auto-home-apply-'));
    process.env.CODEX_HOME = home;

    await mkdir(path.join(home, 'archived_sessions'), { recursive: true });
    await writeFile(
      path.join(home, 'archived_sessions', 'rollout-1.jsonl'),
      [
        JSON.stringify({
          timestamp: new Date().toISOString(),
          type: 'session_meta',
          payload: { id: 'thread-2', cwd: '/repo/app' },
        }),
        JSON.stringify({
          timestamp: new Date().toISOString(),
          type: 'response_item',
          payload: { role: 'user', content: [{ type: 'input_text', text: 'CI checks are failing repeatedly' }] },
        }),
      ].join('\n'),
      'utf8',
    );

    setIsTTY(true);
    vi.spyOn(fsUtils, 'confirmYesNo').mockResolvedValue(true);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const code = await runAutomations('.', {
      format: 'json',
      verbose: false,
      force: false,
      apply: true,
      maxSuggestions: 5,
      includeBodyFallback: true,
      threadsLimit: 200,
      dataSource: 'local',
      appServerTimeoutMs: 1000,
    });

    expect(code).toBe(EXIT_CODES.PARTIAL_SUCCESS);
    const payload = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as {
      applied: Array<{ filePath: string }>;
    };

    expect(payload.applied.length).toBeGreaterThan(0);
    const createdFile = payload.applied[0]?.filePath;
    expect(createdFile).toBeTruthy();
    const content = await readFile(String(createdFile), 'utf8');
    expect(content).toContain('version = 1');
    expect(content).toContain('id = ');
    expect(content).toContain('name = ');
    expect(content).toContain('prompt = ');
    expect(content).toContain('rrule = "RRULE:');
    expect(content).toContain('created_at = ');
    expect(content).toContain('updated_at = ');
  });
});
