import { spawn } from 'node:child_process';
import { access, readFile, readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import type { AutomationRecord, ThreadSignal } from '../types/models.js';

interface SqliteRow {
  [key: string]: string;
}

interface CodexLocalResult {
  automations: AutomationRecord[];
  threadSignals: ThreadSignal[];
  warnings: string[];
}

function codexHome(): string {
  return process.env.CODEX_HOME || path.join(process.env.HOME || '', '.codex');
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function parseInteger(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return undefined;
  }
  return parsed;
}

function toSqlValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value);
}

function parseSqlRows(stdout: string, columns: string[]): SqliteRow[] {
  if (!stdout.trim()) {
    return [];
  }
  const lines = stdout
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);

  return lines.map((line) => {
    const cells = line.split('\u001f');
    const row: SqliteRow = {};
    for (let index = 0; index < columns.length; index += 1) {
      row[columns[index] as string] = cells[index] ?? '';
    }
    return row;
  });
}

async function runSqliteQuery(dbPath: string, query: string, columns: string[]): Promise<SqliteRow[]> {
  return new Promise<SqliteRow[]>((resolve, reject) => {
    const child = spawn('sqlite3', ['-separator', '\u001f', dbPath, query], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (error) => {
      reject(error);
    });
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `sqlite3 exited with code ${code ?? -1}`));
        return;
      }
      resolve(parseSqlRows(stdout, columns));
    });
  });
}

async function readAutomationTomlRecords(automationsDir: string): Promise<{
  records: Map<string, AutomationRecord>;
  warnings: string[];
}> {
  const warnings: string[] = [];
  const records = new Map<string, AutomationRecord>();

  if (!(await pathExists(automationsDir))) {
    warnings.push('missing_source: automations_dir_not_found');
    return { records, warnings };
  }

  const entries = await readdir(automationsDir, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) {
      continue;
    }
    const automationId = entry.name;
    const filePath = path.join(automationsDir, entry.name, 'automation.toml');
    if (!(await pathExists(filePath))) {
      warnings.push(`missing_source: automation_toml_missing:${automationId}`);
      continue;
    }
    try {
      const content = await readFile(filePath, 'utf8');
      const parsed = parseToml(content) as Record<string, unknown>;
      const cwdsRaw = parsed.cwds;
      const cwds = Array.isArray(cwdsRaw)
        ? cwdsRaw.map((item) => String(item)).sort((a, b) => a.localeCompare(b))
        : [];
      records.set(automationId, {
        id: automationId,
        name: typeof parsed.name === 'string' ? parsed.name : automationId,
        prompt: typeof parsed.prompt === 'string' ? parsed.prompt : '',
        status: parsed.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
        rrule:
          typeof parsed.rrule === 'string' && parsed.rrule.length > 0
            ? parsed.rrule
            : 'FREQ=HOURLY;INTERVAL=24;BYMINUTE=0',
        cwds,
        createdAt: 0,
        updatedAt: 0,
      });
    } catch (error) {
      warnings.push(`parse_error: automation_toml:${automationId}:${(error as Error).message}`);
    }
  }

  return { records, warnings };
}

async function readSqliteAutomations(
  dbPath: string,
): Promise<{ records: Map<string, AutomationRecord>; warnings: string[] }> {
  const warnings: string[] = [];
  const records = new Map<string, AutomationRecord>();
  if (!(await pathExists(dbPath))) {
    warnings.push('missing_source: codex_sqlite_db_not_found');
    return { records, warnings };
  }

  const query = [
    'select',
    "coalesce(id,''),",
    "coalesce(name,''),",
    "coalesce(prompt,''),",
    "coalesce(status,'ACTIVE'),",
    "coalesce(rrule,'FREQ=HOURLY;INTERVAL=24;BYMINUTE=0'),",
    "coalesce(cwds,'[]'),",
    'coalesce(created_at,0),',
    'coalesce(updated_at,0),',
    'coalesce(next_run_at,0),',
    'coalesce(last_run_at,0)',
    'from automations;',
  ].join(' ');

  try {
    const rows = await runSqliteQuery(dbPath, query, [
      'id',
      'name',
      'prompt',
      'status',
      'rrule',
      'cwds',
      'created_at',
      'updated_at',
      'next_run_at',
      'last_run_at',
    ]);

    for (const row of rows) {
      const id = row.id || '';
      if (!id) {
        continue;
      }
      let parsedCwds: string[] = [];
      try {
        const decoded = JSON.parse(row.cwds || '[]') as unknown;
        if (Array.isArray(decoded)) {
          parsedCwds = decoded.map((item) => String(item)).sort((a, b) => a.localeCompare(b));
        }
      } catch {
        parsedCwds = [];
      }

      records.set(id, {
        id,
        name: row.name || id,
        prompt: row.prompt || '',
        status: row.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
        rrule: row.rrule || 'FREQ=HOURLY;INTERVAL=24;BYMINUTE=0',
        cwds: parsedCwds,
        createdAt: parseInteger(row.created_at) ?? 0,
        updatedAt: parseInteger(row.updated_at) ?? 0,
        nextRunAt: parseInteger(row.next_run_at),
        lastRunAt: parseInteger(row.last_run_at),
      });
    }
  } catch (error) {
    warnings.push(`parse_error: sqlite_automations:${(error as Error).message}`);
  }

  return { records, warnings };
}

async function readSqliteThreadSignals(dbPath: string): Promise<{ signals: ThreadSignal[]; warnings: string[] }> {
  const warnings: string[] = [];
  const signals: ThreadSignal[] = [];
  if (!(await pathExists(dbPath))) {
    return { signals, warnings };
  }

  const runQuery = [
    'select',
    "coalesce(thread_id,''),",
    "coalesce(thread_title,''),",
    "coalesce(inbox_summary,''),",
    "coalesce(source_cwd,''),",
    'coalesce(created_at,0),',
    'coalesce(updated_at,0),',
    "coalesce(archived_user_message,''),",
    "coalesce(archived_assistant_message,'')",
    'from automation_runs;',
  ].join(' ');

  const inboxQuery = [
    'select',
    "coalesce(thread_id,''),",
    "coalesce(title,''),",
    "coalesce(description,''),",
    "coalesce('', ''),",
    'coalesce(created_at,0),',
    'coalesce(created_at,0),',
    "coalesce('', ''),",
    "coalesce('', '')",
    'from inbox_items;',
  ].join(' ');

  try {
    const runRows = await runSqliteQuery(dbPath, runQuery, [
      'thread_id',
      'thread_title',
      'inbox_summary',
      'source_cwd',
      'created_at',
      'updated_at',
      'archived_user_message',
      'archived_assistant_message',
    ]);
    for (const row of runRows) {
      signals.push({
        source: 'automation_runs',
        threadId: row.thread_id || undefined,
        title: row.thread_title || undefined,
        summary: row.inbox_summary || undefined,
        cwd: row.source_cwd || undefined,
        createdAt: parseInteger(row.created_at) ?? 0,
        updatedAt: parseInteger(row.updated_at) ?? parseInteger(row.created_at) ?? 0,
        archivedUserMessage: row.archived_user_message || undefined,
        archivedAssistantMessage: row.archived_assistant_message || undefined,
      });
    }
  } catch (error) {
    warnings.push(`parse_error: sqlite_automation_runs:${(error as Error).message}`);
  }

  try {
    const inboxRows = await runSqliteQuery(dbPath, inboxQuery, [
      'thread_id',
      'thread_title',
      'inbox_summary',
      'source_cwd',
      'created_at',
      'updated_at',
      'archived_user_message',
      'archived_assistant_message',
    ]);
    for (const row of inboxRows) {
      signals.push({
        source: 'inbox_items',
        threadId: row.thread_id || undefined,
        title: row.thread_title || undefined,
        summary: row.inbox_summary || undefined,
        createdAt: parseInteger(row.created_at) ?? 0,
        updatedAt: parseInteger(row.updated_at) ?? parseInteger(row.created_at) ?? 0,
      });
    }
  } catch (error) {
    warnings.push(`parse_error: sqlite_inbox_items:${(error as Error).message}`);
  }

  return { signals, warnings };
}

function toSnippet(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const compact = value.replace(/\s+/g, ' ').trim();
  if (!compact) {
    return undefined;
  }
  return compact.slice(0, 300);
}

async function readArchivedSessionSignals(archivedDir: string): Promise<{ signals: ThreadSignal[]; warnings: string[] }> {
  const warnings: string[] = [];
  const signals: ThreadSignal[] = [];

  if (!(await pathExists(archivedDir))) {
    warnings.push('missing_source: archived_sessions_dir_not_found');
    return { signals, warnings };
  }

  const entries = await readdir(archivedDir, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) {
      continue;
    }

    const filePath = path.join(archivedDir, entry.name);
    let content = '';
    try {
      content = await readFile(filePath, 'utf8');
    } catch (error) {
      warnings.push(`parse_error: archived_session_read:${entry.name}:${(error as Error).message}`);
      continue;
    }

    let threadId: string | undefined;
    let timestamp = 0;
    let cwd: string | undefined;
    let userSnippet: string | undefined;
    let assistantSnippet: string | undefined;

    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      try {
        const parsed = JSON.parse(trimmed) as {
          timestamp?: string;
          type?: string;
          payload?: Record<string, unknown>;
        };
        if (parsed.timestamp) {
          const millis = Date.parse(parsed.timestamp);
          if (Number.isFinite(millis) && millis > 0) {
            timestamp = Math.max(timestamp, millis);
          }
        }

        if (parsed.type === 'session_meta') {
          const payload = parsed.payload ?? {};
          threadId = toSqlValue(payload.id) || threadId;
          cwd = toSqlValue(payload.cwd) || cwd;
        }

        if (parsed.type === 'response_item') {
          const payload = parsed.payload ?? {};
          if (toSqlValue(payload.role) === 'user' && !userSnippet) {
            userSnippet = toSnippet(JSON.stringify(payload).slice(0, 600));
          }
          if (toSqlValue(payload.role) === 'assistant' && !assistantSnippet) {
            assistantSnippet = toSnippet(JSON.stringify(payload).slice(0, 600));
          }
        }
      } catch {
        warnings.push(`parse_error: archived_session_json:${entry.name}`);
      }
    }

    signals.push({
      source: 'archived_sessions',
      threadId,
      title: entry.name.replace(/\.jsonl$/, ''),
      cwd,
      createdAt: timestamp,
      updatedAt: timestamp,
      archivedUserMessage: userSnippet,
      archivedAssistantMessage: assistantSnippet,
    });
  }

  return { signals, warnings };
}

function normalizeSignals(signals: ThreadSignal[], limit: number): ThreadSignal[] {
  const merged = new Map<string, ThreadSignal>();

  const ordered = [...signals].sort((left, right) => {
    if (right.updatedAt !== left.updatedAt) {
      return right.updatedAt - left.updatedAt;
    }
    const leftKey = `${left.threadId || ''}:${left.source}:${left.title || ''}`;
    const rightKey = `${right.threadId || ''}:${right.source}:${right.title || ''}`;
    return leftKey.localeCompare(rightKey);
  });

  for (const signal of ordered) {
    const key = signal.threadId || `${signal.source}:${signal.title || ''}:${signal.updatedAt}`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, signal);
      continue;
    }
    merged.set(key, {
      ...existing,
      title: existing.title || signal.title,
      summary: existing.summary || signal.summary,
      cwd: existing.cwd || signal.cwd,
      createdAt: Math.min(existing.createdAt, signal.createdAt),
      updatedAt: Math.max(existing.updatedAt, signal.updatedAt),
      archivedUserMessage: existing.archivedUserMessage || signal.archivedUserMessage,
      archivedAssistantMessage: existing.archivedAssistantMessage || signal.archivedAssistantMessage,
    });
  }

  return [...merged.values()]
    .sort((left, right) => {
      if (right.updatedAt !== left.updatedAt) {
        return right.updatedAt - left.updatedAt;
      }
      const leftKey = `${left.threadId || ''}:${left.source}:${left.title || ''}`;
      const rightKey = `${right.threadId || ''}:${right.source}:${right.title || ''}`;
      return leftKey.localeCompare(rightKey);
    })
    .slice(0, limit);
}

export async function loadCodexLocalArtifacts(params?: { threadsLimit?: number }): Promise<CodexLocalResult> {
  const home = codexHome();
  const automationsDir = path.join(home, 'automations');
  const dbPath = path.join(home, 'sqlite', 'codex-dev.db');
  const archivedDir = path.join(home, 'archived_sessions');

  const [toml, sqliteAutomations, sqliteSignals, archivedSignals] = await Promise.all([
    readAutomationTomlRecords(automationsDir),
    readSqliteAutomations(dbPath),
    readSqliteThreadSignals(dbPath),
    readArchivedSessionSignals(archivedDir),
  ]);

  const warnings = [
    ...toml.warnings,
    ...sqliteAutomations.warnings,
    ...sqliteSignals.warnings,
    ...archivedSignals.warnings,
  ];

  const merged = new Map<string, AutomationRecord>();

  for (const [id, record] of sqliteAutomations.records.entries()) {
    merged.set(id, record);
  }
  for (const [id, record] of toml.records.entries()) {
    const fromSqlite = merged.get(id);
    merged.set(id, {
      ...record,
      createdAt: fromSqlite?.createdAt ?? record.createdAt,
      updatedAt: fromSqlite?.updatedAt ?? record.updatedAt,
      nextRunAt: fromSqlite?.nextRunAt,
      lastRunAt: fromSqlite?.lastRunAt,
    });
  }

  const automations = [...merged.values()].sort((left, right) => left.id.localeCompare(right.id));
  const threadSignals = normalizeSignals(
    [...sqliteSignals.signals, ...archivedSignals.signals],
    params?.threadsLimit ?? 200,
  );

  if (automations.length === 0 && threadSignals.length === 0) {
    warnings.push('missing_source: no_local_codex_artifacts');
  }

  return { automations, threadSignals, warnings };
}

export async function loadCodexLocalAutomations(): Promise<{ automations: AutomationRecord[]; warnings: string[] }> {
  const home = codexHome();
  const automationsDir = path.join(home, 'automations');
  const dbPath = path.join(home, 'sqlite', 'codex-dev.db');
  const [toml, sqliteAutomations] = await Promise.all([
    readAutomationTomlRecords(automationsDir),
    readSqliteAutomations(dbPath),
  ]);
  const warnings = [...toml.warnings, ...sqliteAutomations.warnings];
  const merged = new Map<string, AutomationRecord>();
  for (const [id, record] of sqliteAutomations.records.entries()) {
    merged.set(id, record);
  }
  for (const [id, record] of toml.records.entries()) {
    const fromSqlite = merged.get(id);
    merged.set(id, {
      ...record,
      createdAt: fromSqlite?.createdAt ?? record.createdAt,
      updatedAt: fromSqlite?.updatedAt ?? record.updatedAt,
      nextRunAt: fromSqlite?.nextRunAt,
      lastRunAt: fromSqlite?.lastRunAt,
    });
  }
  return {
    automations: [...merged.values()].sort((left, right) => left.id.localeCompare(right.id)),
    warnings,
  };
}

export async function loadCodexLocalThreadSignals(params?: {
  threadsLimit?: number;
}): Promise<{ threadSignals: ThreadSignal[]; warnings: string[] }> {
  const home = codexHome();
  const dbPath = path.join(home, 'sqlite', 'codex-dev.db');
  const archivedDir = path.join(home, 'archived_sessions');
  const [sqliteSignals, archivedSignals] = await Promise.all([
    readSqliteThreadSignals(dbPath),
    readArchivedSessionSignals(archivedDir),
  ]);
  const warnings = [...sqliteSignals.warnings, ...archivedSignals.warnings];
  const threadSignals = normalizeSignals(
    [...sqliteSignals.signals, ...archivedSignals.signals],
    params?.threadsLimit ?? 200,
  );
  if (threadSignals.length === 0) {
    warnings.push('missing_source: no_local_thread_signals');
  }
  return { threadSignals, warnings };
}
