import { parse as parseToml } from 'smol-toml';
import { generateMcpConfigResult } from './mcp-config.js';
import { sortObjectKeys } from '../utils/json.js';
import type { AnalysisResult } from '../types/models.js';

interface TomlRecord {
  [key: string]: unknown;
}

export interface CodexConfigGenerationResult {
  content: string;
  warnings: string[];
  driftDetected: boolean;
  mcpServerCount: number;
}

function isPlainObject(value: unknown): value is TomlRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTomlPrimitive(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function isTomlPrimitiveArray(value: unknown): value is Array<string | number | boolean> {
  return Array.isArray(value) && value.every((item) => isTomlPrimitive(item));
}

function quoteTomlString(value: string): string {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n')}"`;
}

function renderTomlValue(value: string | number | boolean): string {
  if (typeof value === 'string') {
    return quoteTomlString(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  return Number.isFinite(value) ? String(value) : '0';
}

function renderKey(key: string): string {
  if (/^[A-Za-z0-9_-]+$/.test(key)) {
    return key;
  }
  return quoteTomlString(key);
}

function renderTomlRecord(record: TomlRecord): string {
  const lines: string[] = [];

  function renderSection(section: TomlRecord, path: string[]): void {
    const scalarEntries = Object.entries(section)
      .filter(([, value]) => isTomlPrimitive(value) || isTomlPrimitiveArray(value))
      .sort(([a], [b]) => a.localeCompare(b));
    const objectEntries = Object.entries(section)
      .filter(([, value]) => isPlainObject(value))
      .sort(([a], [b]) => a.localeCompare(b));

    if (path.length > 0) {
      lines.push(`[${path.map(renderKey).join('.')}]`);
    }

    for (const [key, value] of scalarEntries) {
      if (isTomlPrimitive(value)) {
        lines.push(`${renderKey(key)} = ${renderTomlValue(value)}`);
      } else if (isTomlPrimitiveArray(value)) {
        const serialized = value.map((item) => renderTomlValue(item)).join(', ');
        lines.push(`${renderKey(key)} = [${serialized}]`);
      }
    }

    if (path.length > 0 || scalarEntries.length > 0) {
      lines.push('');
    }

    for (const [key, value] of objectEntries) {
      renderSection(value as TomlRecord, [...path, key]);
    }
  }

  renderSection(record, []);
  return `${lines.join('\n').replace(/\n+$/g, '\n')}`;
}

function normalizeMcpSection(record: TomlRecord): TomlRecord {
  if (isPlainObject(record.mcp_servers)) {
    return sortObjectKeys(record.mcp_servers as TomlRecord);
  }
  if (isPlainObject(record.mcpServers)) {
    return sortObjectKeys(record.mcpServers as TomlRecord);
  }
  return {};
}

export function generateCodexConfigResult(params: {
  existingToml: string | null;
  analysis: AnalysisResult;
}): CodexConfigGenerationResult {
  const warnings: string[] = [];
  let existing: TomlRecord = {};

  if (params.existingToml) {
    try {
      const parsed = parseToml(params.existingToml) as TomlRecord;
      existing = isPlainObject(parsed) ? parsed : {};
    } catch (error) {
      warnings.push(`parse_error: codex_config_toml:${(error as Error).message}`);
      existing = {};
    }
  }

  const mcpConfigResult = generateMcpConfigResult(params.analysis);
  warnings.push(...mcpConfigResult.warnings);
  const parsedMcp = JSON.parse(mcpConfigResult.content) as { mcpServers?: Record<string, unknown> };
  const nextMcpServers = sortObjectKeys((parsedMcp.mcpServers ?? {}) as TomlRecord);

  const previousMcpServers = normalizeMcpSection(existing);
  const driftDetected = JSON.stringify(previousMcpServers) !== JSON.stringify(nextMcpServers);

  const next: TomlRecord = { ...existing };
  delete next.mcpServers;
  next.mcp_servers = nextMcpServers;
  const normalized = sortObjectKeys(next);

  return {
    content: renderTomlRecord(normalized),
    warnings,
    driftDetected,
    mcpServerCount: Object.keys(nextMcpServers).length,
  };
}
