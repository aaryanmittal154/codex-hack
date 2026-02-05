import path from 'node:path';
import type { McpServerConfig, McpServerEntry } from '../types/models.js';

interface MapEntry {
  name: string;
  config: McpServerConfig;
  envVars?: string[];
}

const DEPENDENCY_MCP_MAP: Record<string, MapEntry> = {
  pg: {
    name: 'postgres',
    config: {
      type: 'stdio',
      command: 'npx',
      args: ['-y', '@bytebase/dbhub', '--dsn', '${DATABASE_URL}'],
    },
    envVars: ['DATABASE_URL'],
  },
  mongoose: {
    name: 'mongodb',
    config: { type: 'stdio', command: 'npx', args: ['-y', 'mongo-mcp'] },
  },
  redis: {
    name: 'redis',
    config: { type: 'stdio', command: 'uvx', args: ['mcp-redis'] },
  },
  '@sentry/node': {
    name: 'sentry',
    config: { type: 'http', url: 'https://mcp.sentry.dev/mcp' },
  },
  playwright: {
    name: 'playwright',
    config: { type: 'stdio', command: 'npx', args: ['@playwright/mcp'] },
  },
  puppeteer: {
    name: 'puppeteer',
    config: { type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-puppeteer'] },
  },
};

const FILE_PATTERN_MCP_MAP: Record<string, MapEntry> = {
  '.github/': {
    name: 'github',
    config: { type: 'http', url: 'https://api.githubcopilot.com/mcp/' },
  },
  '.git/': {
    name: 'git',
    config: { type: 'stdio', command: 'uvx', args: ['mcp-server-git', '--repository', '.'] },
  },
};

export function detectMcpServersFromCodebase(params: {
  dependencies: string[];
  files: string[];
  root: string;
}): {
  matched: McpServerEntry[];
  unmatchedDependencies: string[];
} {
  const matched: McpServerEntry[] = [];
  const dependencyMatched = new Set<string>();

  for (const dependency of params.dependencies) {
    const mapping = DEPENDENCY_MCP_MAP[dependency];
    if (!mapping) {
      continue;
    }
    matched.push({
      name: mapping.name,
      config: mapping.config,
      envVars: mapping.envVars,
      source: 'dependency',
      matchedBy: dependency,
    });
    dependencyMatched.add(dependency);
  }

  const normalizedFiles = params.files.map((file) => file.replaceAll('\\', '/'));
  for (const [pattern, mapping] of Object.entries(FILE_PATTERN_MCP_MAP)) {
    const fullPattern = path.join(params.root, pattern).replaceAll('\\', '/');
    if (!normalizedFiles.some((file) => file.includes(fullPattern))) {
      continue;
    }
    matched.push({
      name: mapping.name,
      config: mapping.config,
      envVars: mapping.envVars,
      source: 'file-pattern',
      matchedBy: pattern,
    });
  }

  const dedup = new Map<string, McpServerEntry>();
  for (const item of matched) {
    if (!dedup.has(item.name)) {
      dedup.set(item.name, item);
    }
  }

  return {
    matched: [...dedup.values()].sort((a, b) => a.name.localeCompare(b.name)),
    unmatchedDependencies: params.dependencies.filter((dep) => !dependencyMatched.has(dep)),
  };
}

export { DEPENDENCY_MCP_MAP, FILE_PATTERN_MCP_MAP };
