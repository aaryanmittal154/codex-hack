import path from 'node:path';
import type { AutomationRecord, AutomationSuggestion, ThreadSignal } from '../types/models.js';

const ACTION_KEYWORDS = [
  'ci',
  'test',
  'release',
  'dependency',
  'deps',
  'security',
  'deploy',
  'docs',
  'refactor',
  'bug',
  'incident',
  'performance',
] as const;

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'the',
  'for',
  'with',
  'to',
  'of',
  'in',
  'on',
  'at',
  'is',
  'it',
  'this',
  'that',
  'from',
  'by',
  'as',
  'or',
  'we',
  'you',
  'our',
  'your',
]);

const DEFAULT_MIN_CONFIDENCE = 0.65;

interface Cluster {
  key: string;
  action: string;
  signals: ThreadSignal[];
  cwdCounts: Map<string, number>;
  tokenCounts: Map<string, number>;
  latestUpdatedAt: number;
}

function normalizeText(value: string | undefined): string {
  return (value ?? '').toLowerCase();
}

function tokenize(value: string | undefined): string[] {
  return normalizeText(value)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

function detectAction(signal: ThreadSignal, includeBodyFallback: boolean): string {
  const base = [signal.title, signal.summary, signal.cwd].join(' ').toLowerCase();
  for (const keyword of ACTION_KEYWORDS) {
    if (base.includes(keyword)) {
      return keyword;
    }
  }

  if (includeBodyFallback) {
    const fallback = `${signal.archivedUserMessage ?? ''} ${signal.archivedAssistantMessage ?? ''}`.toLowerCase();
    for (const keyword of ACTION_KEYWORDS) {
      if (fallback.includes(keyword)) {
        return keyword;
      }
    }
  }

  return 'general';
}

function buildClusterKey(signal: ThreadSignal, action: string): string {
  const cwd = signal.cwd ? path.basename(signal.cwd).toLowerCase() : 'global';
  const topTokens = tokenize(`${signal.title ?? ''} ${signal.summary ?? ''}`).slice(0, 3).join('-') || 'misc';
  return `${action}|${cwd}|${topTokens}`;
}

function inferName(action: string): string {
  switch (action) {
    case 'ci':
    case 'test':
      return 'Weekly Engineering Summary';
    case 'dependency':
    case 'deps':
      return 'Weekly Dependency Hygiene';
    case 'release':
      return 'Weekly Release Notes';
    case 'security':
      return 'Weekly Security Review';
    case 'deploy':
      return 'Deploy Readiness Check';
    case 'docs':
      return 'Weekly Docs Sweep';
    case 'performance':
      return 'Performance Regression Check';
    default:
      return 'Weekly Engineering Follow-up';
  }
}

function inferPrompt(action: string): string {
  switch (action) {
    case 'ci':
    case 'test':
      return 'Review latest failing CI/test signals, summarize root causes, and propose minimal fix steps.';
    case 'dependency':
    case 'deps':
      return 'Review dependency update opportunities, highlight risks, and suggest prioritized updates.';
    case 'release':
      return 'Summarize merged changes and open risks to prepare release notes for the latest cycle.';
    case 'security':
      return 'Scan recent work for security-sensitive changes and produce a prioritized risk summary.';
    case 'deploy':
      return 'Check deploy readiness, summarize blockers, and list concrete pre-deploy actions.';
    case 'docs':
      return 'Review recent code and identify documentation updates that should be made this week.';
    case 'performance':
      return 'Inspect recent changes for performance regressions and summarize likely hotspots and next checks.';
    default:
      return 'Summarize recurring engineering work from recent threads and propose concrete next actions.';
  }
}

function inferRrule(signals: ThreadSignal[]): string {
  const hours = new Map<number, number>();
  const days = new Map<number, number>();
  for (const signal of signals) {
    const date = new Date(signal.updatedAt || signal.createdAt || Date.now());
    const hour = Number.isFinite(date.getTime()) ? date.getHours() : 9;
    const day = Number.isFinite(date.getTime()) ? date.getDay() : 1;
    hours.set(hour, (hours.get(hour) ?? 0) + 1);
    days.set(day, (days.get(day) ?? 0) + 1);
  }

  const preferredHour = [...hours.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 9;
  const preferredDay = [...days.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 1;
  const byDay = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][preferredDay] ?? 'MO';
  return `FREQ=WEEKLY;BYDAY=${byDay};BYHOUR=${preferredHour};BYMINUTE=0`;
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 && right.size === 0) {
    return 1;
  }
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) {
      intersection += 1;
    }
  }
  const union = left.size + right.size - intersection;
  if (union === 0) {
    return 0;
  }
  return intersection / union;
}

function findBestMatchingAutomation(candidate: {
  name: string;
  prompt: string;
  cwds: string[];
}, existing: AutomationRecord[]): { automationId?: string; score: number } {
  const nameTokens = new Set(tokenize(candidate.name));
  const promptTokens = new Set(tokenize(candidate.prompt));
  const cwdTokens = new Set(candidate.cwds.map((cwd) => cwd.toLowerCase()));

  let bestId: string | undefined;
  let bestScore = 0;

  for (const item of existing) {
    const score =
      jaccard(nameTokens, new Set(tokenize(item.name))) * 0.45 +
      jaccard(promptTokens, new Set(tokenize(item.prompt))) * 0.35 +
      jaccard(cwdTokens, new Set(item.cwds.map((cwd) => cwd.toLowerCase()))) * 0.2;
    if (score > bestScore) {
      bestScore = score;
      bestId = item.id;
    }
  }

  return { automationId: bestScore >= 0.55 ? bestId : undefined, score: bestScore };
}

function buildClusters(signals: ThreadSignal[], includeBodyFallback: boolean): Cluster[] {
  const clusters = new Map<string, Cluster>();

  for (const signal of signals) {
    const action = detectAction(signal, includeBodyFallback);
    const key = buildClusterKey(signal, action);
    const cwd = signal.cwd || 'global';
    const tokens = tokenize(`${signal.title ?? ''} ${signal.summary ?? ''}`);

    const cluster = clusters.get(key) ?? {
      key,
      action,
      signals: [],
      cwdCounts: new Map<string, number>(),
      tokenCounts: new Map<string, number>(),
      latestUpdatedAt: 0,
    };

    cluster.signals.push(signal);
    cluster.cwdCounts.set(cwd, (cluster.cwdCounts.get(cwd) ?? 0) + 1);
    for (const token of tokens) {
      cluster.tokenCounts.set(token, (cluster.tokenCounts.get(token) ?? 0) + 1);
    }
    cluster.latestUpdatedAt = Math.max(cluster.latestUpdatedAt, signal.updatedAt || signal.createdAt);

    clusters.set(key, cluster);
  }

  return [...clusters.values()];
}

function roundConfidence(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function computeConfidence(cluster: Cluster, allSignalsCount: number): number {
  const now = Date.now();
  const maxWindowMs = 1000 * 60 * 60 * 24 * 30;
  const delta = Math.max(0, now - cluster.latestUpdatedAt);
  const recencyScore = Math.max(0, 1 - delta / maxWindowMs);
  const frequencyScore = Math.min(1, cluster.signals.length / Math.max(5, Math.ceil(allSignalsCount / 3)));

  const total = cluster.signals.length;
  const dominantCwd = [...cluster.cwdCounts.values()].sort((a, b) => b - a)[0] ?? 0;
  const consistencyScore = total > 0 ? dominantCwd / total : 0;

  return roundConfidence(recencyScore * 0.3 + frequencyScore * 0.35 + consistencyScore * 0.35);
}

export function suggestAutomations(params: {
  automations: AutomationRecord[];
  threadSignals: ThreadSignal[];
  maxSuggestions?: number;
  minConfidence?: number;
  includeBodyFallback?: boolean;
  workspaceRoot?: string;
}): AutomationSuggestion[] {
  const includeBodyFallback = params.includeBodyFallback ?? true;
  const minConfidence = params.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  const normalizedRoot = params.workspaceRoot?.replaceAll('\\', '/').replace(/\/+$/g, '').toLowerCase();
  const scopedSignals = normalizedRoot
    ? params.threadSignals.filter((signal) => {
        const cwd = signal.cwd?.replaceAll('\\', '/').replace(/\/+$/g, '').toLowerCase();
        return Boolean(cwd && (cwd === normalizedRoot || cwd.startsWith(`${normalizedRoot}/`)));
      })
    : params.threadSignals;

  const clusters = buildClusters(scopedSignals, includeBodyFallback).filter((cluster) => cluster.signals.length > 0);

  const suggestions: AutomationSuggestion[] = [];

  for (const cluster of clusters) {
    const confidence = computeConfidence(cluster, scopedSignals.length);

    const cwds = [...cluster.cwdCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map((entry) => entry[0])
      .sort((a, b) => a.localeCompare(b));

    const name = inferName(cluster.action);
    const prompt = inferPrompt(cluster.action);
    const rrule = inferRrule(cluster.signals);
    const match = findBestMatchingAutomation({ name, prompt, cwds }, params.automations);

    suggestions.push({
      action: match.automationId ? 'update' : 'create',
      automationId: match.automationId,
      name,
      prompt,
      rrule,
      cwds,
      confidence,
      evidence: {
        threadCount: cluster.signals.length,
        latestUpdatedAt: cluster.latestUpdatedAt,
        sources: [...new Set(cluster.signals.map((signal) => signal.source))].sort((a, b) => a.localeCompare(b)),
      },
      reasonCodes: [
        cluster.action === 'general' ? 'general_pattern' : `action_${cluster.action}`,
        confidence >= minConfidence ? 'eligible_apply' : 'below_apply_threshold',
      ],
    });
  }

  const dedup = new Map<string, AutomationSuggestion>();
  for (const suggestion of suggestions) {
    const key = `${suggestion.name.toLowerCase()}|${suggestion.rrule}|${suggestion.cwds.join('|').toLowerCase()}`;
    const previous = dedup.get(key);
    if (!previous || suggestion.confidence > previous.confidence) {
      dedup.set(key, suggestion);
    }
  }

  return [...dedup.values()]
    .sort((left, right) => {
      if (right.confidence !== left.confidence) {
        return right.confidence - left.confidence;
      }
      if (right.evidence.latestUpdatedAt !== left.evidence.latestUpdatedAt) {
        return right.evidence.latestUpdatedAt - left.evidence.latestUpdatedAt;
      }
      return left.name.localeCompare(right.name);
    })
    .slice(0, params.maxSuggestions ?? 10);
}

export const AUTOMATION_SUGGESTER_DEFAULTS = {
  minConfidence: DEFAULT_MIN_CONFIDENCE,
} as const;
