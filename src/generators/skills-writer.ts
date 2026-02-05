import path from 'node:path';
import type { AnalysisResult, SkillBundle, SkillLayout } from '../types/models.js';
import type { EnrichmentOutput } from '../utils/enrichment.js';
import {
  enforceBodyBudget,
  toKebabCase,
  trimDescription,
  validateSkillFrontmatter,
} from '../utils/skill.js';
import { listFilesRecursive } from '../utils/fs.js';

export interface SkillFile {
  path: string;
  content: string;
}

interface GenerateSkillsOptions {
  layout: SkillLayout;
  bundle: SkillBundle;
  withAgentsMetadata: boolean;
}

interface SkillDefinition {
  name: string;
  description: string;
  body: string;
  references: Record<string, string>;
  metadata: {
    displayName: string;
    shortDescription: string;
    defaultPrompt: string;
    mcpDependencies?: string[];
  };
}

function quoteYaml(input: string): string {
  return `"${input.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

function buildFrontmatter(name: string, description: string): string {
  const frontmatter = { name, description: trimDescription(description) };
  const warnings = validateSkillFrontmatter(frontmatter);
  if (warnings.length > 0) {
    throw new Error(`Invalid skill frontmatter for "${name}": ${warnings.join(' ')}`);
  }
  return ['---', `name: ${frontmatter.name}`, `description: ${frontmatter.description}`, '---', ''].join('\n');
}

function renderSkillMd(skill: SkillDefinition): string {
  return `${buildFrontmatter(skill.name, skill.description)}${enforceBodyBudget(skill.body)}\n`;
}

function renderAgentsMetadata(skill: SkillDefinition): string {
  const lines = [
    'interface:',
    `  display_name: ${quoteYaml(skill.metadata.displayName)}`,
    `  short_description: ${quoteYaml(skill.metadata.shortDescription)}`,
    `  default_prompt: ${quoteYaml(skill.metadata.defaultPrompt)}`,
  ];

  if ((skill.metadata.mcpDependencies ?? []).length > 0) {
    lines.push('tool_dependencies:');
    for (const mcpName of skill.metadata.mcpDependencies ?? []) {
      lines.push('  - type: "mcp"');
      lines.push(`    value: ${quoteYaml(mcpName)}`);
      lines.push(`    description: ${quoteYaml(`MCP server "${mcpName}" used by this workflow`)}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function normalizeToRootRelative(filePath: string, root: string): string {
  const normalizedRoot = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return filePath.startsWith(normalizedRoot) ? filePath.slice(normalizedRoot.length) : filePath;
}

async function renderProjectStructure(root: string): Promise<string> {
  const files = await listFilesRecursive(root);
  const relative = files
    .map((file) => normalizeToRootRelative(file, root))
    .sort((a, b) => a.localeCompare(b));
  return ['# Project Structure', '', ...relative.map((file) => `- ${file}`), ''].join('\n');
}

function renderTechStack(analysis: AnalysisResult): string {
  const techLines = analysis.techs.length
    ? analysis.techs.map((tech) => `- ${tech.name}${tech.version ? ` (${tech.version})` : ''}`)
    : ['- TODO: No technologies detected from manifests.'];

  const languageLines = Object.entries(analysis.languages)
    .sort((a, b) => b[1] - a[1])
    .map(([language, value]) => `- ${language}: ${(value * 100).toFixed(2)}%`);

  return ['# Tech Stack', '', '## Technologies', ...techLines, '', '## Languages', ...languageLines, ''].join('\n');
}

function renderSummary(analysis: AnalysisResult): string {
  return [
    '# Summary',
    '',
    `- Project: ${analysis.repo.projectName}`,
    `- Root: ${analysis.repo.root}`,
    `- Monorepo: ${analysis.repo.monorepo ? 'yes' : 'no'}`,
    `- Package manager: ${analysis.repo.packageManager}`,
    `- Dependencies: ${analysis.dependencies.length}`,
    `- Frameworks: ${analysis.frameworks.map((framework) => framework.name).join(', ') || 'none detected'}`,
    '',
  ].join('\n');
}

function renderCommandsReference(analysis: AnalysisResult): string {
  const commands = [
    ['Install', analysis.commands.install?.command],
    ['Dev', analysis.commands.dev?.command],
    ['Test', analysis.commands.test?.command],
    ['Single test', analysis.commands.singleTest?.command],
    ['Lint + typecheck', analysis.commands.lintTypecheck?.command],
    ['Fix lint', analysis.commands.lintFix?.command],
    ['Build', analysis.commands.build?.command],
  ];

  return ['# Commands', '', ...commands.map(([label, command]) => `- ${label}: ${command ? `\`${command}\`` : 'TODO'}`), ''].join(
    '\n',
  );
}

function skillRoots(layout: SkillLayout): string[] {
  if (layout === 'dual') {
    return [path.join('.codex', 'skills'), path.join('.agents', 'skills')];
  }
  if (layout === 'agents') {
    return [path.join('.agents', 'skills')];
  }
  if (layout === 'claude') {
    return [path.join('.claude', 'skills')];
  }
  return [path.join('.codex', 'skills')];
}

function baseSkillDefinitions(
  analysis: AnalysisResult,
  enrichment: EnrichmentOutput | null,
  projectStructureReferencePath: string,
): SkillDefinition[] {
  const projectSkillName = toKebabCase(analysis.repo.projectName);
  const mcpDependencies = analysis.mcpMatches.slice(0, 2).map((match) => match.name);

  const referenceSkill: SkillDefinition = {
    name: projectSkillName,
    description: `Repository reference skill for ${analysis.repo.projectName}. Use when implementing, reviewing, refactoring, or debugging code in this repository.`,
    body: [
      '# Project Reference',
      '',
      `Use this skill when making changes in ${analysis.repo.projectName}.`,
      '',
      '## What to read first',
      '- Read references/summary.md for project metadata.',
      '- Read references/tech-stack.md for stack and language signals.',
      `- Read references/project-structure.md for the full repository tree (${projectStructureReferencePath} source).`,
      '',
      '## Working style',
      '- Keep changes deterministic and test-backed.',
      '- Prefer narrow patches with explicit assumptions.',
    ].join('\n'),
    references: {},
    metadata: {
      displayName: `${analysis.repo.projectName} Reference`,
      shortDescription: 'Repository map and high-signal context for this project.',
      defaultPrompt: 'Use this repository reference before making non-trivial code changes.',
    },
  };

  const conventionsBody =
    enrichment?.conventionsSkillBody ??
    [
      '# Project Conventions',
      '',
      '## TypeScript and modules',
      '- Use strict TypeScript settings and avoid `any` in exported APIs.',
      '- Prefer named exports and small modules with clear responsibilities.',
      '',
      '## Testing and CI safety',
      analysis.commands.test
        ? `- Run \`${analysis.commands.test.command}\` before merging changes.`
        : '- Define a deterministic test command and run it before merging changes.',
      '- Keep snapshot updates intentional and reviewable.',
      '',
      '## Generator discipline',
      '- Keep generated files deterministic and stable.',
      '- Put large details in references/ files to keep skill bodies concise.',
    ].join('\n');

  const conventionsSkill: SkillDefinition = {
    name: 'project-conventions',
    description:
      'Project coding conventions for this repository. Use when writing new code, reviewing pull requests, refactoring modules, or updating generated outputs.',
    body: conventionsBody,
    references: {},
    metadata: {
      displayName: 'Project Conventions',
      shortDescription: 'Coding standards and workflow guardrails for this repository.',
      defaultPrompt: 'Apply these conventions while implementing or reviewing changes.',
    },
  };

  const registrySkill: SkillDefinition = {
    name: 'agentconfig-registry-triage',
    description:
      'Diagnose MCP registry candidate misses, low-confidence scoring, and registry offline fallback behavior in this repository.',
    body: [
      '# Agentconfig Registry Triage',
      '',
      'Use this skill when registry suggestions are missing, noisy, or unexpectedly auto-added.',
      '',
      '## Workflow',
      '- Reproduce with `--verbose` and collect registry candidates and warnings.',
      '- Check score thresholds and reasons before changing defaults.',
      '- Preserve non-fatal offline fallback behavior and existing exit-code semantics.',
      '- Add or update tests for any scoring or warning behavior changes.',
      '',
      '## References',
      '- See references/registry-debug-checklist.md for a deterministic triage sequence.',
    ].join('\n'),
    references: {
      'registry-debug-checklist.md': [
        '# Registry Debug Checklist',
        '',
        '- Confirm dependency appears in `analysis.unmatchedDependencies`.',
        '- Validate registry candidate score and reasons.',
        '- Ensure `config` exists before auto-add.',
        '- Verify name collision warnings remain non-fatal.',
        '- Verify JSON/text output surfaces candidate details.',
      ].join('\n'),
    },
    metadata: {
      displayName: 'Registry Triage',
      shortDescription: 'Debug MCP registry scoring and fallback behavior.',
      defaultPrompt: 'Investigate why MCP registry candidate selection looks incorrect.',
      mcpDependencies,
    },
  };

  const authoringSkill: SkillDefinition = {
    name: 'agentconfig-skill-authoring',
    description:
      'Create or update generated skills with strict frontmatter constraints, clear trigger descriptions, and deterministic references for Codex-compatible skill execution.',
    body: [
      '# Agentconfig Skill Authoring',
      '',
      'Use this skill when modifying generated SKILL.md files or skill metadata.',
      '',
      '## Rules',
      '- Keep frontmatter `name` single-line and <= 100 characters.',
      '- Keep frontmatter `description` single-line and <= 500 characters.',
      '- Make `description` explicit about when to trigger the skill.',
      '- Keep SKILL body concise and move detailed guidance to references/.',
      '',
      '## References',
      '- See references/skill-spec.md for local generation constraints.',
    ].join('\n'),
    references: {
      'skill-spec.md': [
        '# Skill Constraints',
        '',
        '- Required fields: `name`, `description`.',
        '- Skills should be deterministic and repository-specific.',
        '- Avoid autogenerated fluff; keep instructions operational.',
        '- Use `agents/openai.yaml` when metadata output is enabled.',
      ].join('\n'),
    },
    metadata: {
      displayName: 'Skill Authoring',
      shortDescription: 'Author strict, trigger-safe, Codex-compatible skills.',
      defaultPrompt: 'Refine generated skill metadata and instructions for quality and trigger precision.',
    },
  };

  const contractsSkill: SkillDefinition = {
    name: 'agentconfig-cli-contracts',
    description:
      'Protect command-level behavior for init, skills, mcp, agents, and doctor commands, including dry-run, force, and exit-code contracts.',
    body: [
      '# Agentconfig CLI Contracts',
      '',
      'Use this skill when changing command options, outputs, or run behavior.',
      '',
      '## Contract checks',
      '- Preserve deterministic dry-run output shape.',
      '- Preserve non-interactive conflict behavior and exit codes.',
      '- Keep JSON output backward compatible unless intentionally versioned.',
      '- Update tests and snapshots when command contracts change.',
      '',
      '## References',
      '- See references/cli-contracts.md for command and output expectations.',
    ].join('\n'),
    references: {
      'cli-contracts.md': [
        '# CLI Contract Notes',
        '',
        '- `init` generates mcp + agents + skills.',
        '- `skills` only generates skills files.',
        '- `doctor` reports environment and target health.',
        '- JSON output must include warnings/suggestions/plans fields.',
      ].join('\n'),
    },
    metadata: {
      displayName: 'CLI Contracts',
      shortDescription: 'Preserve command behavior and output contracts.',
      defaultPrompt: 'Review this change for command behavior regressions and missing tests.',
    },
  };

  const snapshotsSkill: SkillDefinition = {
    name: 'agentconfig-snapshot-maintenance',
    description:
      'Maintain fixture and snapshot consistency for generators and integration tests after analyzer, command, or writer changes.',
    body: [
      '# Agentconfig Snapshot Maintenance',
      '',
      'Use this skill when generated outputs or fixtures change.',
      '',
      '## Workflow',
      '- Run full test suite and identify snapshot deltas.',
      '- Verify each snapshot change corresponds to intended behavior.',
      '- Keep fixture inputs minimal and deterministic.',
      '- Avoid introducing unstable absolute paths or nondeterministic ordering.',
      '',
      '## References',
      '- See references/snapshot-workflow.md for a safe update checklist.',
    ].join('\n'),
    references: {
      'snapshot-workflow.md': [
        '# Snapshot Workflow',
        '',
        '- Reproduce snapshot changes with a clean test run.',
        '- Validate ordering and hash stability.',
        '- Update snapshots only after behavior-level review.',
        '- Confirm `npm run test` passes before merging.',
      ].join('\n'),
    },
    metadata: {
      displayName: 'Snapshot Maintenance',
      shortDescription: 'Keep generator snapshots deterministic and reviewable.',
      defaultPrompt: 'Update and validate snapshot outputs for this repository.',
    },
  };

  return [referenceSkill, conventionsSkill, registrySkill, authoringSkill, contractsSkill, snapshotsSkill];
}

function minimumSkills(skills: SkillDefinition[], projectSkillName: string): SkillDefinition[] {
  return skills.filter((skill) => skill.name === projectSkillName || skill.name === 'project-conventions');
}

export async function generateSkills(
  analysis: AnalysisResult,
  enrichment: EnrichmentOutput | null,
  options: GenerateSkillsOptions,
): Promise<SkillFile[]> {
  const projectSkillName = toKebabCase(analysis.repo.projectName);
  const projectStructure = await renderProjectStructure(analysis.repo.root);
  const summary = renderSummary(analysis);
  const techStack = renderTechStack(analysis);
  const commands = renderCommandsReference(analysis);

  const allSkillDefs = baseSkillDefinitions(analysis, enrichment, path.join(analysis.repo.root, 'references/project-structure.md'));
  const selectedSkills = options.bundle === 'minimal' ? minimumSkills(allSkillDefs, projectSkillName) : allSkillDefs;

  const files: SkillFile[] = [];
  for (const rootDir of skillRoots(options.layout)) {
    for (const skill of selectedSkills) {
      const skillBase = path.join(rootDir, skill.name);
      files.push({
        path: path.join(skillBase, 'SKILL.md'),
        content: renderSkillMd(skill),
      });

      const references: Record<string, string> = {
        ...skill.references,
      };

      if (skill.name === projectSkillName) {
        references['summary.md'] = summary;
        references['project-structure.md'] = projectStructure;
        references['tech-stack.md'] = techStack;
      }
      if (skill.name === 'project-conventions') {
        references['summary.md'] = summary;
        references['commands.md'] = commands;
      }

      for (const [referenceName, content] of Object.entries(references)) {
        files.push({
          path: path.join(skillBase, 'references', referenceName),
          content: `${content.endsWith('\n') ? content : `${content}\n`}`,
        });
      }

      if (options.withAgentsMetadata) {
        files.push({
          path: path.join(skillBase, 'agents', 'openai.yaml'),
          content: renderAgentsMetadata(skill),
        });
      }
    }
  }

  return files;
}
