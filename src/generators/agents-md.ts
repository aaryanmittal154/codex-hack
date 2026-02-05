import type { AnalysisResult } from '../types/models.js';
import type { EnrichmentOutput } from '../utils/enrichment.js';

export interface AgentDocFile {
  path: string;
  content: string;
}

const AGENT_GUIDE_BASELINE = '2026-02-05';

function listTopTechs(analysis: AnalysisResult): string {
  const byDetected = analysis.techs.slice(0, 10).map((t) =>
    t.version ? `${t.name} ${t.version}` : t.name,
  );
  if (byDetected.length > 0) {
    return byDetected.join(', ');
  }
  const byLanguage = Object.entries(analysis.languages)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([lang, pct]) => `${lang} ${(pct * 100).toFixed(0)}%`);
  return byLanguage.join(', ') || 'TODO: Confirm primary stack.';
}

function renderCommandLine(label: string, command?: string): string {
  if (!command) {
    return `- ${label}: TODO`;
  }
  return `- ${label}: \`${command}\``;
}

function normalizeSeparators(value: string): string {
  return value.replaceAll('\\', '/');
}

function pickMajorDirectories(analysis: AnalysisResult): string[] {
  const ignored = new Set([
    'node_modules',
    'dist',
    '.git',
    '.agentconfig',
    '.codex',
    '.agents',
    '.claude',
  ]);
  const ranked = ['src', 'test', 'packages', 'apps', 'services', 'scripts', 'docs'];
  const discovered = new Set<string>();
  const normalizedRoot = `${normalizeSeparators(analysis.repo.root).replace(/\/+$/, '')}/`;

  for (const absoluteFilePath of analysis.detectedFiles) {
    const normalized = normalizeSeparators(absoluteFilePath);
    if (!normalized.startsWith(normalizedRoot)) {
      continue;
    }
    const relative = normalized.slice(normalizedRoot.length);
    if (!relative.includes('/')) {
      continue;
    }
    const [firstSegment] = relative.split('/');
    if (!firstSegment || firstSegment.startsWith('.') || ignored.has(firstSegment)) {
      continue;
    }
    discovered.add(firstSegment);
  }

  const ordered: string[] = [];
  for (const candidate of ranked) {
    if (discovered.delete(candidate)) {
      ordered.push(candidate);
    }
  }
  return [...ordered, ...[...discovered].sort((a, b) => a.localeCompare(b))].slice(0, 8);
}

function renderSubdirectoryGuide(dirName: string): string {
  if (dirName === 'src') {
    return [
      '# AGENTS.md',
      '',
      'Scope: `src/`',
      '',
      '## Mission',
      'Implement runtime logic with strict typing and deterministic behavior.',
      '',
      '## Contracts',
      '- Keep modules focused and composable.',
      '- Keep side effects near command orchestration and utility boundaries.',
      '- Preserve output stability for generated artifacts.',
      '',
      '## Validation',
      '- Run `npm run test` for behavior changes.',
      '- Run `npm run typecheck` when changing shared contracts.',
      '',
      '## Codex Threads',
      '- Link implementation decisions to a Codex app thread in `docs/codex-thread-ledger.md`.',
    ].join('\n');
  }

  if (dirName === 'test') {
    return [
      '# AGENTS.md',
      '',
      'Scope: `test/`',
      '',
      '## Mission',
      'Protect command contracts, generator determinism, and integration behavior.',
      '',
      '## Rules',
      '- Keep tests deterministic and focused on externally observable behavior.',
      '- Update snapshots only when behavior changes are intentional.',
      '- Prefer minimal fixtures and explicit assertions.',
      '',
      '## Codex Threads',
      '- Record why each snapshot or fixture update was necessary in `docs/codex-thread-ledger.md`.',
    ].join('\n');
  }

  if (dirName === 'packages' || dirName === 'apps' || dirName === 'services') {
    return [
      '# AGENTS.md',
      '',
      `Scope: \`${dirName}/\``,
      '',
      '## Mission',
      'Maintain clear ownership boundaries for multi-package development.',
      '',
      '## Rules',
      '- Keep package-local changes isolated whenever possible.',
      '- Promote shared abstractions only when duplication is demonstrably harmful.',
      '- Document cross-package behavior changes and affected consumers.',
      '',
      '## Codex Threads',
      '- Track cross-package tradeoffs in `docs/codex-thread-ledger.md` with impacted paths.',
    ].join('\n');
  }

  return [
    '# AGENTS.md',
    '',
    `Scope: \`${dirName}/\``,
    '',
    '## Mission',
    'Keep this directory maintainable, deterministic, and clearly owned.',
    '',
    '## Rules',
    '- Favor explicit contracts over implicit behavior.',
    '- Keep edits narrowly scoped and test-backed.',
    '- Update documentation when behavior changes.',
    '',
    '## Codex Threads',
    '- Record major decisions in `docs/codex-thread-ledger.md`.',
  ].join('\n');
}

function generateCodexThreadLedgerTemplate(): string {
  return [
    '# Codex Thread Ledger',
    '',
    'Purpose: map implementation decisions to Codex app chat threads.',
    '',
    '## Entry Template',
    '',
    '### YYYY-MM-DD - <short title>',
    '- Thread: `<thread-title>` (`<thread-url-or-id>`)',
    '- Decision: `<what changed and why>`',
    '- Files: `<path list>`',
    '- Validation: `<commands + pass/fail>`',
    '- Risks: `<remaining concerns or none>`',
    '',
    '## Rules',
    '- One entry per meaningful decision cluster.',
    '- Keep entries factual and concise.',
    '- Include exact commands used for validation.',
  ].join('\n');
}

export function generateAgentsMd(
  analysis: AnalysisResult,
  enrichment: EnrichmentOutput | null,
): string {
  const projectOverview =
    enrichment?.projectOverview ??
    `Repository ${analysis.repo.projectName}. ${analysis.repo.monorepo ? 'Monorepo layout.' : 'Single-package layout.'}`;

  const styleBullets =
    enrichment?.codeStyleBullets ?? [
      'Use strict typing and prefer explicit interfaces for shared object shapes.',
      'Keep modules small and use named exports for reusable utilities.',
      'TODO: Confirm linting and formatting conventions for this repository.',
    ];

  const architectureBullets =
    enrichment?.architectureBullets ?? [
      analysis.repo.monorepo
        ? 'Monorepo detected from workspace markers.'
        : 'Single package project detected from root manifests.',
      analysis.frameworks.length
        ? `Framework hints: ${analysis.frameworks.map((f) => f.name).join(', ')}.`
        : 'TODO: Document architecture boundaries and module ownership.',
    ];

  const lines: string[] = [
    '# AGENTS.md',
    '',
    `Baseline standard: ${AGENT_GUIDE_BASELINE}`,
    '',
    '## Project overview',
    projectOverview,
    '',
    '## Commands',
    renderCommandLine('Install', analysis.commands.install?.command),
    renderCommandLine('Dev', analysis.commands.dev?.command),
    renderCommandLine('Test', analysis.commands.test?.command),
    renderCommandLine('Single test', analysis.commands.singleTest?.command),
    renderCommandLine('Lint + typecheck', analysis.commands.lintTypecheck?.command),
    renderCommandLine('Fix lint', analysis.commands.lintFix?.command),
    renderCommandLine('Build', analysis.commands.build?.command),
    '',
    '## Tech stack',
    listTopTechs(analysis),
    '',
    '## Code style',
    ...styleBullets.map((line) => `- ${line}`),
    '',
    '## Architecture',
    ...architectureBullets.map((line) => `- ${line}`),
    '',
    '## Codex app threads',
    '- Treat Codex chat threads as decision artifacts for non-trivial changes.',
    '- Capture thread title/URL, decisions, touched files, and validation runs.',
    '- Use `docs/codex-thread-ledger.md` as the canonical decision log.',
  ];

  return `${lines.join('\n')}\n`;
}

export function generateAgentDocs(
  analysis: AnalysisResult,
  enrichment: EnrichmentOutput | null,
): AgentDocFile[] {
  const files: AgentDocFile[] = [{ path: 'AGENTS.md', content: generateAgentsMd(analysis, enrichment) }];

  for (const dirName of pickMajorDirectories(analysis)) {
    files.push({
      path: `${dirName}/AGENTS.md`,
      content: `${renderSubdirectoryGuide(dirName)}\n`,
    });
  }

  files.push({
    path: 'docs/codex-thread-ledger.md',
    content: `${generateCodexThreadLedgerTemplate()}\n`,
  });

  return files;
}
