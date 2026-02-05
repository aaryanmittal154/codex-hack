import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { McpServerConfig, RegistryCandidate, RegistrySuggestion } from '../types/models.js';

interface RegistryPackage {
  identifier?: string;
  transport?: { type?: string } | string;
  environmentVariables?: Array<{ name?: string; isSecret?: boolean }>;
}

interface RegistryRemote {
  type?: string;
  url?: string;
}

interface RegistryServerPayload {
  name?: string;
  packages?: RegistryPackage[];
  remotes?: RegistryRemote[];
}

interface RegistryServerItem {
  server?: RegistryServerPayload;
  name?: string;
  packages?: RegistryPackage[];
  remotes?: RegistryRemote[];
}

interface RegistryResponse {
  servers?: RegistryServerItem[];
}

interface RegistryCacheEntry {
  fetchedAt: number;
  candidates: RegistryCandidate[];
}

interface RegistryCacheFile {
  version: number;
  entries: Record<string, RegistryCacheEntry>;
}

const REGISTRY_BASE_URL = 'https://registry.modelcontextprotocol.io/v0/servers';
const CACHE_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 1200;
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_LIMIT_PER_DEPENDENCY = 3;
const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const GENERIC_DEPENDENCY_TOKENS = new Set([
  'openai',
  'typescript',
  'commander',
  'dotenv',
  'chalk',
  'eslint',
  'prettier',
  'react',
  'next',
  'vite',
  'vitest',
  'jest',
  'node',
  'npm',
]);

function clampScore(score: number): number {
  return Number(Math.max(0, Math.min(1, score)).toFixed(4));
}

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function normalizeDependencyToken(dependency: string): string {
  const trimmed = dependency.startsWith('@') ? dependency.slice(1) : dependency;
  const parts = trimmed.split('/');
  return parts[parts.length - 1] ?? trimmed;
}

function normalizeServerKey(name: string): string {
  const simple = name.includes('/') ? (name.split('/').pop() ?? name) : name;
  return simple
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'mcp-server';
}

function normalizeTransport(transport?: string): 'stdio' | 'http' | 'sse' | undefined {
  if (!transport) return undefined;
  if (transport === 'stdio') return 'stdio';
  if (transport === 'sse') return 'sse';
  if (transport === 'http' || transport === 'streamable-http') return 'http';
  return undefined;
}

function scoreCandidate(candidate: Omit<RegistryCandidate, 'score' | 'reasons'>): RegistryCandidate {
  const reasons: string[] = [];
  let score = 0;
  const depToken = normalizeDependencyToken(candidate.dependency).toLowerCase();
  const pkg = (candidate.packageIdentifier ?? '').toLowerCase();

  if (pkg && pkg.includes(depToken)) {
    score += 0.45;
    reasons.push('package identifier matches dependency');
  }

  const depTokens = new Set(tokenize(depToken));
  const serverTokens = new Set(tokenize(candidate.serverName));
  const hasServerOverlap = [...depTokens].some((token) => serverTokens.has(token));
  if (hasServerOverlap) {
    score += 0.25;
    reasons.push('server name overlaps dependency');
  }

  if (candidate.transport === 'stdio' || candidate.transport === 'http') {
    score += 0.1;
    reasons.push(`preferred transport ${candidate.transport}`);
  }

  const envCount = candidate.environmentVariables.length;
  const envBonus = Math.max(0, 0.1 - Math.min(0.1, envCount * 0.02));
  score += envBonus;
  reasons.push(envCount === 0 ? 'no required environment variables' : `${envCount} environment variables required`);

  const secretCount = candidate.environmentVariables.filter((envVar) => envVar.isSecret).length;
  if (secretCount > 0) {
    const penalty = Math.min(0.2, secretCount * 0.05);
    score -= penalty;
    reasons.push(`secret env vars penalty (${secretCount})`);
  }

  if (GENERIC_DEPENDENCY_TOKENS.has(depToken)) {
    score -= 0.25;
    reasons.push('generic dependency penalty');
  }

  return {
    ...candidate,
    score: clampScore(score),
    reasons,
  };
}

export function isGenericRegistryDependency(dependency: string): boolean {
  return GENERIC_DEPENDENCY_TOKENS.has(normalizeDependencyToken(dependency).toLowerCase());
}

function candidateKey(candidate: RegistryCandidate): string {
  return `${candidate.serverName}|${candidate.packageIdentifier ?? ''}|${candidate.transport ?? ''}`;
}

function toSuggestion(candidate: RegistryCandidate): RegistrySuggestion {
  return {
    dependency: candidate.dependency,
    query: candidate.dependency,
    serverName: candidate.serverName,
    packageIdentifier: candidate.packageIdentifier,
    transport: candidate.transport,
    environmentVariables: candidate.environmentVariables,
  };
}

function resolveServerPayload(item: RegistryServerItem): RegistryServerPayload {
  if (item.server) {
    return item.server;
  }
  return item;
}

function packageTransport(pkg: RegistryPackage): string | undefined {
  if (typeof pkg.transport === 'string') {
    return pkg.transport;
  }
  return pkg.transport?.type;
}

function toConfigForPackage(identifier: string | undefined, transport: 'stdio' | 'http' | 'sse' | undefined): McpServerConfig | undefined {
  if (!identifier) {
    return undefined;
  }
  if (transport === 'stdio') {
    return {
      type: 'stdio',
      command: 'npx',
      args: ['-y', identifier],
    };
  }
  return undefined;
}

function toConfigForRemote(remote: RegistryRemote): McpServerConfig | undefined {
  const url = remote.url;
  const transport = normalizeTransport(remote.type);
  if (!url || !transport || transport === 'stdio') {
    return undefined;
  }
  return {
    type: transport,
    url,
  };
}

function extractCandidatesFromPayload(
  dependency: string,
  payload: RegistryResponse,
): Array<Omit<RegistryCandidate, 'score' | 'reasons'>> {
  const candidates: Array<Omit<RegistryCandidate, 'score' | 'reasons'>> = [];
  for (const item of payload.servers ?? []) {
    const server = resolveServerPayload(item);
    const baseName = normalizeServerKey(server.name ?? 'mcp-server');
    const packages = server.packages ?? [];
    const remotes = server.remotes ?? [];

    for (const pkg of packages) {
      const transport = normalizeTransport(packageTransport(pkg));
      const environmentVariables = (pkg.environmentVariables ?? [])
        .filter((envVar) => Boolean(envVar?.name))
        .map((envVar) => ({
          name: envVar.name as string,
          isSecret: Boolean(envVar.isSecret),
        }));
      const packageIdentifier = pkg.identifier;
      candidates.push({
        dependency,
        serverName: baseName,
        packageIdentifier,
        transport,
        environmentVariables,
        config: toConfigForPackage(packageIdentifier, transport),
      });
    }

    for (const remote of remotes) {
      const config = toConfigForRemote(remote);
      const transport = config?.type;
      candidates.push({
        dependency,
        serverName: baseName,
        packageIdentifier: server.name,
        transport,
        environmentVariables: [],
        config,
      });
    }

    if (packages.length === 0 && remotes.length === 0) {
      candidates.push({
        dependency,
        serverName: baseName,
        packageIdentifier: server.name,
        transport: undefined,
        environmentVariables: [],
        config: undefined,
      });
    }
  }
  return candidates;
}

function rankAndTrimCandidates(
  candidates: Array<Omit<RegistryCandidate, 'score' | 'reasons'>>,
  limitPerDependency: number,
): RegistryCandidate[] {
  const scored = candidates.map(scoreCandidate);
  const deduped = new Map<string, RegistryCandidate>();
  for (const candidate of scored) {
    const key = candidateKey(candidate);
    const previous = deduped.get(key);
    if (!previous || candidate.score > previous.score) {
      deduped.set(key, candidate);
    }
  }

  return [...deduped.values()]
    .sort((a, b) => b.score - a.score || a.serverName.localeCompare(b.serverName))
    .slice(0, limitPerDependency);
}

async function mapWithConcurrency<T, R>(
  values: T[],
  limit: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (values.length === 0) {
    return [];
  }

  const results: R[] = new Array(values.length);
  let index = 0;

  async function worker(): Promise<void> {
    while (true) {
      const current = index;
      index += 1;
      if (current >= values.length) {
        return;
      }
      results[current] = await mapper(values[current] as T, current);
    }
  }

  const workers = Array.from({ length: Math.min(limit, values.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function readCache(cachePath: string): Promise<RegistryCacheFile> {
  const raw = await readFile(cachePath, 'utf8');
  const parsed = JSON.parse(raw) as RegistryCacheFile;
  if (typeof parsed !== 'object' || parsed === null || typeof parsed.entries !== 'object' || parsed.version !== CACHE_VERSION) {
    throw new Error('Invalid registry cache format');
  }
  return parsed;
}

function getCacheKey(dependency: string, limitPerDependency: number): string {
  return `${CACHE_VERSION}:${limitPerDependency}:${dependency}`;
}

export async function fetchRegistryCandidates(
  dependencies: string[],
  options: {
    root: string;
    timeoutMs?: number;
    concurrency?: number;
    limitPerDependency?: number;
    cacheTtlMs?: number;
    verbose?: boolean;
  },
): Promise<{ candidates: RegistryCandidate[]; warnings: string[]; suggestions: RegistrySuggestion[] }> {
  const warnings: string[] = [];
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const limitPerDependency = options.limitPerDependency ?? DEFAULT_LIMIT_PER_DEPENDENCY;
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const cachePath = path.join(options.root, '.agentconfig', 'registry-cache.json');
  let cache: RegistryCacheFile = { version: CACHE_VERSION, entries: {} };
  let cacheDirty = false;

  try {
    cache = await readCache(cachePath);
  } catch (error) {
    if (options.verbose) {
      warnings.push(`Registry cache unavailable: ${(error as Error).message}`);
    }
  }

  const now = Date.now();
  const dependencyResults = await mapWithConcurrency(dependencies, concurrency, async (dependency) => {
    const key = getCacheKey(dependency, limitPerDependency);
    const cached = cache.entries[key];
    if (cached && now - cached.fetchedAt < cacheTtlMs) {
      return cached.candidates;
    }

    const url = `${REGISTRY_BASE_URL}?search=${encodeURIComponent(dependency)}&limit=${limitPerDependency}`;
    try {
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        warnings.push(`Registry lookup failed for ${dependency}: HTTP ${response.status}`);
        return [];
      }

      const payload = (await response.json()) as RegistryResponse;
      const extracted = extractCandidatesFromPayload(dependency, payload);
      const ranked = rankAndTrimCandidates(extracted, limitPerDependency);
      cache.entries[key] = {
        fetchedAt: now,
        candidates: ranked,
      };
      cacheDirty = true;
      return ranked;
    } catch (error) {
      warnings.push(`Registry lookup failed for ${dependency}: ${(error as Error).message}`);
      return [];
    }
  });

  if (cacheDirty) {
    try {
      await mkdir(path.dirname(cachePath), { recursive: true });
      await writeFile(cachePath, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
    } catch (error) {
      if (options.verbose) {
        warnings.push(`Registry cache write failed: ${(error as Error).message}`);
      }
    }
  }

  const candidates = dependencyResults.flat();
  const suggestions = candidates.map(toSuggestion);
  return { candidates, warnings, suggestions };
}

export async function checkRegistryHealth(): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`${REGISTRY_BASE_URL}?limit=1`, { headers: { accept: 'application/json' } });
    if (!res.ok) {
      return { ok: false, message: `Registry returned HTTP ${res.status}` };
    }
    return { ok: true, message: 'Registry reachable' };
  } catch (error) {
    return { ok: false, message: `Registry unreachable: ${(error as Error).message}` };
  }
}

export const REGISTRY_DEFAULTS = {
  timeoutMs: DEFAULT_TIMEOUT_MS,
  concurrency: DEFAULT_CONCURRENCY,
  limitPerDependency: DEFAULT_LIMIT_PER_DEPENDENCY,
  cacheTtlMs: DEFAULT_CACHE_TTL_MS,
  autoAddThreshold: 0.9,
} as const;
