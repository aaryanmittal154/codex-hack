import path from 'node:path';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { loadCodexLocalArtifacts } from '../src/utils/codex-local.js';

function hasSqlite3(): boolean {
  const result = spawnSync('sqlite3', ['--version'], { encoding: 'utf8' });
  return result.status === 0;
}

async function seedSqlite(dbPath: string): Promise<void> {
  const script = [
    'create table if not exists automations (id text primary key, name text, prompt text, status text, next_run_at integer, last_run_at integer, cwds text, rrule text, created_at integer, updated_at integer);',
    'create table if not exists automation_runs (thread_id text primary key, automation_id text, status text, read_at integer, thread_title text, source_cwd text, inbox_title text, inbox_summary text, created_at integer, updated_at integer, archived_user_message text, archived_assistant_message text, archived_reason text);',
    'create table if not exists inbox_items (id text primary key, title text, description text, thread_id text, read_at integer, created_at integer);',
    "insert into automations (id, name, prompt, status, next_run_at, last_run_at, cwds, rrule, created_at, updated_at) values ('weekly-eng','Weekly Engineering Summary','Summarize weekly work','ACTIVE',100,90,'[\"/repo\"]','FREQ=WEEKLY;BYDAY=FR;BYHOUR=10;BYMINUTE=0',10,20);",
    "insert into automation_runs (thread_id, automation_id, status, thread_title, source_cwd, inbox_summary, created_at, updated_at, archived_user_message, archived_assistant_message) values ('thread-1','weekly-eng','done','CI follow-up thread','/repo','Check CI health',11,21,'Need CI checks','Will triage CI');",
    "insert into inbox_items (id, title, description, thread_id, created_at) values ('inbox-1','Dependency cleanup','check deps','thread-2',30);",
  ].join(' ');

  const result = spawnSync('sqlite3', [dbPath, script], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(result.stderr || 'failed to seed sqlite');
  }
}

afterEach(() => {
  delete process.env.CODEX_HOME;
});

describe('codex-local loader', () => {
  it('reads TOML automations and merges sqlite runtime state', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'agentconfig-codex-home-'));
    process.env.CODEX_HOME = home;

    await mkdir(path.join(home, 'automations', 'weekly-eng'), { recursive: true });
    await writeFile(
      path.join(home, 'automations', 'weekly-eng', 'automation.toml'),
      [
        'name = "Weekly Engineering Summary"',
        'prompt = "Summarize weekly work from local threads"',
        'status = "ACTIVE"',
        'rrule = "FREQ=WEEKLY;BYDAY=FR;BYHOUR=10;BYMINUTE=0"',
        'cwds = ["/repo", "/repo/sub"]',
        '',
      ].join('\n'),
      'utf8',
    );

    await mkdir(path.join(home, 'archived_sessions'), { recursive: true });
    await writeFile(
      path.join(home, 'archived_sessions', 'rollout-1.jsonl'),
      [
        JSON.stringify({
          timestamp: '2026-02-01T00:00:00.000Z',
          type: 'session_meta',
          payload: { id: 'arch-thread', cwd: '/repo' },
        }),
      ].join('\n'),
      'utf8',
    );

    if (hasSqlite3()) {
      await mkdir(path.join(home, 'sqlite'), { recursive: true });
      await seedSqlite(path.join(home, 'sqlite', 'codex-dev.db'));
    }

    const result = await loadCodexLocalArtifacts({ threadsLimit: 100 });

    expect(result.automations.find((item) => item.id === 'weekly-eng')?.nextRunAt).toBe(
      hasSqlite3() ? 100 : undefined,
    );
    expect(result.automations.find((item) => item.id === 'weekly-eng')?.cwds).toEqual(['/repo', '/repo/sub']);
    expect(result.threadSignals.length).toBeGreaterThan(0);
  });

  it('returns warnings and partial data when sources are missing', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'agentconfig-codex-home-missing-'));
    process.env.CODEX_HOME = home;

    const result = await loadCodexLocalArtifacts({ threadsLimit: 50 });

    expect(result.automations).toEqual([]);
    expect(result.threadSignals).toEqual([]);
    expect(result.warnings.some((warning) => warning.includes('missing_source'))).toBe(true);
  });
});
