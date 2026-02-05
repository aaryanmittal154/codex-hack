import type { AnalysisResult, McpServerConfig, RegistryCandidate } from '../types/models.js';
import { sortObjectKeys } from '../utils/json.js';
import { REGISTRY_DEFAULTS } from '../utils/registry.js';

export interface McpConfigGenerationResult {
  content: string;
  autoAddedRegistryServers: string[];
  warnings: string[];
}

function toMcpJsonConfig(config: McpServerConfig): Record<string, unknown> {
  if (config.type === 'stdio') {
    return {
      command: config.command,
      args: config.args,
      ...(config.env ? { env: config.env } : {}),
    };
  }

  return {
    type: config.type,
    url: config.url,
    ...(config.headers ? { headers: config.headers } : {}),
  };
}

function groupTopRegistryCandidates(candidates: RegistryCandidate[]): RegistryCandidate[] {
  const grouped = new Map<string, RegistryCandidate[]>();
  for (const candidate of candidates) {
    const list = grouped.get(candidate.dependency) ?? [];
    list.push(candidate);
    grouped.set(candidate.dependency, list);
  }

  const topCandidates: RegistryCandidate[] = [];
  for (const list of grouped.values()) {
    list.sort((a, b) => b.score - a.score || a.serverName.localeCompare(b.serverName));
    const top = list[0];
    if (top) {
      topCandidates.push(top);
    }
  }
  return topCandidates;
}

function strongEvidence(candidate: RegistryCandidate): boolean {
  const reasons = candidate.reasons.join('|');
  return (
    reasons.includes('package identifier matches dependency') &&
    reasons.includes('server name overlaps dependency')
  );
}

export function generateMcpConfigResult(analysis: AnalysisResult): McpConfigGenerationResult {
  const warnings: string[] = [];
  const autoAddedRegistryServers: string[] = [];
  const mcpServers: Record<string, unknown> = {};

  for (const match of analysis.mcpMatches) {
    mcpServers[match.name] = toMcpJsonConfig(match.config);
  }

  for (const candidate of groupTopRegistryCandidates(analysis.registryCandidates)) {
    if (candidate.score < REGISTRY_DEFAULTS.autoAddThreshold) {
      continue;
    }
    if (!candidate.config) {
      warnings.push(
        `Skipped registry candidate ${candidate.serverName} for ${candidate.dependency}: missing executable config`,
      );
      continue;
    }
    if (!strongEvidence(candidate)) {
      warnings.push(
        `Skipped registry candidate ${candidate.serverName} for ${candidate.dependency}: insufficient scoring evidence`,
      );
      continue;
    }
    if (mcpServers[candidate.serverName]) {
      warnings.push(
        `Skipped registry candidate ${candidate.serverName} for ${candidate.dependency}: server name already exists`,
      );
      continue;
    }

    mcpServers[candidate.serverName] = toMcpJsonConfig(candidate.config);
    autoAddedRegistryServers.push(`${candidate.serverName} (score=${candidate.score.toFixed(2)})`);
  }

  const sorted = sortObjectKeys({ mcpServers });
  return {
    content: `${JSON.stringify(sorted, null, 2)}\n`,
    autoAddedRegistryServers,
    warnings,
  };
}

export function generateMcpConfig(analysis: AnalysisResult): string {
  return generateMcpConfigResult(analysis).content;
}

export function renderRegistrySuggestionLines(analysis: AnalysisResult): string[] {
  return analysis.registryCandidates.map((candidate) => {
    const env = candidate.environmentVariables.length
      ? ` env=${candidate.environmentVariables
          .map((v) => `${v.name}${v.isSecret ? '(secret)' : ''}`)
          .join(',')}`
      : '';
    const pkg = candidate.packageIdentifier ? ` package=${candidate.packageIdentifier}` : '';
    const transport = candidate.transport ? ` transport=${candidate.transport}` : '';
    const reasons = candidate.reasons.length ? ` reasons=${candidate.reasons.join('; ')}` : '';
    return `${candidate.dependency} -> ${candidate.serverName} score=${candidate.score.toFixed(2)}${pkg}${transport}${env}${reasons}`;
  });
}
