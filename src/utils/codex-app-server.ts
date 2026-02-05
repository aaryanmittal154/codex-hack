import type { ThreadSignal } from '../types/models.js';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { parse as parseToml } from 'smol-toml';

interface AppServerClientOptions {
  timeoutMs?: number;
  baseUrl?: string;
  endpointPath?: string;
}

interface AppServerToolResponse {
  warnings: string[];
  payload?: unknown;
}

interface AppServerThreadListItem {
  id: string;
  title?: string;
  updatedAt: number;
  createdAt: number;
}

interface DiscoveredConfig {
  baseUrl?: string;
  endpointPath?: string;
}

function nowMs(): number {
  return Date.now();
}

function normalizeTimestamp(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber)) {
      return asNumber;
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return 0;
}

function toRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function stringifyError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codexHome(): string {
  return process.env.CODEX_HOME || path.join(process.env.HOME || '', '.codex');
}

function readNestedString(root: Record<string, unknown>, first: string, second: string): string | undefined {
  const nested = root[first];
  if (typeof nested !== 'object' || nested === null || Array.isArray(nested)) {
    return undefined;
  }
  const value = (nested as Record<string, unknown>)[second];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

let discoveredConfigPromise: Promise<DiscoveredConfig> | null = null;

async function discoverConfigFromCodexHome(): Promise<DiscoveredConfig> {
  const configPath = path.join(codexHome(), 'config.toml');
  try {
    const content = await readFile(configPath, 'utf8');
    const parsed = parseToml(content) as Record<string, unknown>;
    const baseUrl =
      (typeof parsed.app_server_url === 'string' ? parsed.app_server_url : undefined) ||
      (typeof parsed.appServerUrl === 'string' ? parsed.appServerUrl : undefined) ||
      readNestedString(parsed, 'app_server', 'url') ||
      readNestedString(parsed, 'appServer', 'url');
    const endpointPath =
      (typeof parsed.app_server_path === 'string' ? parsed.app_server_path : undefined) ||
      (typeof parsed.appServerPath === 'string' ? parsed.appServerPath : undefined) ||
      readNestedString(parsed, 'app_server', 'path') ||
      readNestedString(parsed, 'appServer', 'path');
    return { baseUrl, endpointPath };
  } catch {
    return {};
  }
}

async function getDiscoveredConfig(): Promise<DiscoveredConfig> {
  if (!discoveredConfigPromise) {
    discoveredConfigPromise = discoverConfigFromCodexHome();
  }
  return discoveredConfigPromise;
}

function composeUrl(baseUrl: string, endpointPath: string): string {
  return `${baseUrl.replace(/\/$/, '')}${endpointPath.startsWith('/') ? '' : '/'}${endpointPath}`;
}

export async function appServerUrl(options: AppServerClientOptions): Promise<string> {
  const discovered = await getDiscoveredConfig();
  const baseUrl =
    options.baseUrl || process.env.CODEX_APP_SERVER_URL || discovered.baseUrl || 'http://127.0.0.1:4123';
  const endpointPath =
    options.endpointPath || process.env.CODEX_APP_SERVER_PATH || discovered.endpointPath || '/tools/call';
  return composeUrl(baseUrl, endpointPath);
}

export function resetAppServerConfigCacheForTests(): void {
  discoveredConfigPromise = null;
}

async function callTool(toolName: string, args: Record<string, unknown>, options: AppServerClientOptions): Promise<AppServerToolResponse> {
  const warnings: string[] = [];
  if (typeof fetch !== 'function') {
    return { warnings: ['app_server_unavailable:fetch_missing'] };
  }

  const timeoutMs = options.timeoutMs ?? 5000;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const requestUrl = await appServerUrl(options);

  try {
    const response = await fetch(requestUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: toolName,
        arguments: args,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return { warnings: [`app_server_unavailable:http_${response.status}`] };
    }

    const payload = (await response.json()) as unknown;
    return { warnings, payload };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { warnings: ['app_server_timeout'] };
    }
    return { warnings: [`app_server_unavailable:${stringifyError(error)}`] };
  } finally {
    clearTimeout(timeout);
  }
}

function extractThreadListPayload(payload: unknown): Array<Record<string, unknown>> {
  const root = toRecord(payload);
  if (!root) {
    return [];
  }

  const possibleContainers: unknown[] = [payload, root.result, root.data, root.output];
  for (const container of possibleContainers) {
    const record = toRecord(container);
    if (!record) {
      continue;
    }
    const candidates = [record.threads, record.items];
    for (const candidate of candidates) {
      if (Array.isArray(candidate)) {
        return candidate.map((item) => (toRecord(item) ?? {}));
      }
    }
  }

  if (Array.isArray(payload)) {
    return payload.map((item) => (toRecord(item) ?? {}));
  }

  return [];
}

function normalizeThreadListItem(record: Record<string, unknown>): AppServerThreadListItem | null {
  const id = typeof record.id === 'string' ? record.id : typeof record.thread_id === 'string' ? record.thread_id : '';
  if (!id) {
    return null;
  }
  const title =
    typeof record.title === 'string'
      ? record.title
      : typeof record.thread_title === 'string'
        ? record.thread_title
        : undefined;
  const updatedAt =
    normalizeTimestamp(record.updatedAt) ||
    normalizeTimestamp(record.updated_at) ||
    normalizeTimestamp(record.last_message_at) ||
    nowMs();
  const createdAt = normalizeTimestamp(record.createdAt) || normalizeTimestamp(record.created_at) || updatedAt;

  return {
    id,
    title,
    updatedAt,
    createdAt,
  };
}

function extractThreadReadPayload(payload: unknown): Record<string, unknown> | null {
  const root = toRecord(payload);
  if (!root) {
    return null;
  }
  const result = toRecord(root.result);
  const data = toRecord(root.data);
  const output = toRecord(root.output);

  return (
    toRecord(root.thread) ||
    toRecord(result?.thread) ||
    toRecord(data?.thread) ||
    toRecord(output?.thread) ||
    result ||
    data ||
    output ||
    root
  );
}

function extractTextFromTurn(turn: unknown): string {
  const turnRecord = toRecord(turn);
  if (!turnRecord) {
    return '';
  }
  const directText = typeof turnRecord.text === 'string' ? turnRecord.text : '';
  if (directText.trim()) {
    return directText;
  }

  const content = turnRecord.content;
  if (Array.isArray(content)) {
    const chunks: string[] = [];
    for (const item of content) {
      const rec = toRecord(item);
      if (!rec) {
        continue;
      }
      if (typeof rec.text === 'string') {
        chunks.push(rec.text);
      } else if (typeof rec.value === 'string') {
        chunks.push(rec.value);
      }
    }
    return chunks.join(' ').trim();
  }

  return '';
}

export async function listThreadsViaAppServer(params: {
  limit: number;
  archived?: boolean;
  timeoutMs?: number;
}): Promise<{ items: AppServerThreadListItem[]; warnings: string[] }> {
  const response = await callTool(
    'thread/list',
    {
      limit: params.limit,
      includeArchived: params.archived ?? true,
      sortKey: 'updated_at',
    },
    { timeoutMs: params.timeoutMs },
  );

  const rows = extractThreadListPayload(response.payload).map(normalizeThreadListItem).filter((item): item is AppServerThreadListItem => item !== null);

  if (!response.payload) {
    return { items: [], warnings: response.warnings };
  }

  if (rows.length === 0) {
    return { items: [], warnings: [...response.warnings, 'app_server_schema_mismatch:thread_list'] };
  }

  return { items: rows, warnings: response.warnings };
}

export async function readThreadViaAppServer(params: {
  id: string;
  timeoutMs?: number;
}): Promise<{ signal?: ThreadSignal; warnings: string[] }> {
  const response = await callTool(
    'thread/read',
    {
      id: params.id,
      includeTurns: true,
    },
    { timeoutMs: params.timeoutMs },
  );

  if (!response.payload) {
    return { warnings: response.warnings };
  }

  const thread = extractThreadReadPayload(response.payload);
  if (!thread) {
    return { warnings: [...response.warnings, 'app_server_schema_mismatch:thread_read'] };
  }

  const turns = Array.isArray(thread.turns) ? thread.turns : [];
  const userTurn = turns.find((turn) => {
    const record = toRecord(turn);
    return record?.role === 'user';
  });
  const assistantTurn = turns.find((turn) => {
    const record = toRecord(turn);
    return record?.role === 'assistant';
  });

  const title = typeof thread.title === 'string' ? thread.title : undefined;
  const summary = typeof thread.summary === 'string' ? thread.summary : undefined;
  const cwd = typeof thread.cwd === 'string' ? thread.cwd : undefined;
  const createdAt = normalizeTimestamp(thread.createdAt) || normalizeTimestamp(thread.created_at) || nowMs();
  const updatedAt = normalizeTimestamp(thread.updatedAt) || normalizeTimestamp(thread.updated_at) || createdAt;

  return {
    signal: {
      source: 'app_server',
      threadId: params.id,
      title,
      summary,
      cwd,
      createdAt,
      updatedAt,
      archivedUserMessage: extractTextFromTurn(userTurn).slice(0, 300) || undefined,
      archivedAssistantMessage: extractTextFromTurn(assistantTurn).slice(0, 300) || undefined,
    },
    warnings: response.warnings,
  };
}

export async function checkAppServerHealth(params?: { timeoutMs?: number }): Promise<{
  ok: boolean;
  latencyMs: number;
  warnings: string[];
}> {
  const start = nowMs();
  const listed = await listThreadsViaAppServer({ limit: 1, archived: true, timeoutMs: params?.timeoutMs });
  const latencyMs = Math.max(0, nowMs() - start);
  return {
    ok: listed.warnings.length === 0 || listed.items.length > 0,
    latencyMs,
    warnings: listed.warnings,
  };
}
