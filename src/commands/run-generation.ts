import path from 'node:path';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawn } from 'node:child_process';
import { analyzeCodebase } from '../analyzers/index.js';
import { generateMcpConfigResult, renderRegistrySuggestionLines } from '../generators/mcp-config.js';
import { generateAgentDocs } from '../generators/agents-md.js';
import { generateSkills } from '../generators/skills-writer.js';
import { maybeEnrich } from '../utils/enrichment.js';
import { applyPlans, confirmYesNo, fileExists, toPlan } from '../utils/fs.js';
import { outputRunResult, renderAnalysisSummary } from '../utils/logger.js';
import type { CliOptions, GenerationPlan, RunResult } from '../types/models.js';
import {
  recommendedCuratedSkills,
  renderCuratedSkillSuggestionLinesFromSkills,
} from '../utils/skill.js';
import { EXIT_CODES } from '../types/exit-codes.js';

async function preparePlans(params: {
  root: string;
  include: Array<'mcp' | 'agents' | 'skills'>;
  options: CliOptions;
}): Promise<{ plans: GenerationPlan[]; warnings: string[]; suggestions: string[]; registryAutoAdded: string[]; registryCandidates: RunResult['registryCandidates']; registryWarnings: string[]; recommendedCuratedSkills: string[] }> {
  const analysis = await analyzeCodebase(params.root, { verbose: params.options.verbose });
  const enrichment = await maybeEnrich(params.options.enrich, analysis);

  if (params.options.verbose) {
    console.log(renderAnalysisSummary(analysis));
  }

  const plans: GenerationPlan[] = [];
  const warnings: string[] = [...analysis.registryWarnings];
  const curatedSkills = recommendedCuratedSkills(analysis);
  const missingCuratedSkills: string[] = [];
  const codexSkillsDir = path.join(codexHome(), 'skills');
  for (const skillName of curatedSkills) {
    if (!(await pathExists(path.join(codexSkillsDir, skillName)))) {
      missingCuratedSkills.push(skillName);
    }
  }
  const suggestions = [
    ...renderRegistrySuggestionLines(analysis).map((line) => `Registry: ${line}`),
    ...renderCuratedSkillSuggestionLinesFromSkills(missingCuratedSkills).map((line) => `Skills: ${line}`),
  ];
  const registryAutoAdded: string[] = [];
  const registryWarnings: string[] = [...analysis.registryWarnings];

  if (params.include.includes('mcp')) {
    const filePath = path.join(analysis.repo.root, '.mcp.json');
    const mcpResult = generateMcpConfigResult(analysis);
    plans.push(toPlan(filePath, await fileExists(filePath), mcpResult.content));
    warnings.push(...mcpResult.warnings);
    registryWarnings.push(...mcpResult.warnings);
    registryAutoAdded.push(...mcpResult.autoAddedRegistryServers);
  }

  if (params.include.includes('agents')) {
    const docs = generateAgentDocs(analysis, enrichment);
    for (const doc of docs) {
      const filePath = path.join(analysis.repo.root, doc.path);
      plans.push(toPlan(filePath, await fileExists(filePath), doc.content));
    }
  }

  if (params.include.includes('skills')) {
    const skills = await generateSkills(analysis, enrichment, {
      layout: params.options.skillLayout,
      bundle: params.options.skillBundle,
      withAgentsMetadata:
        params.options.withAgentsMetadata ??
        (params.options.skillLayout === 'codex' ||
          params.options.skillLayout === 'agents' ||
          params.options.skillLayout === 'dual'),
    });
    for (const skill of skills) {
      const filePath = path.join(analysis.repo.root, skill.path);
      plans.push(toPlan(filePath, await fileExists(filePath), skill.content));
    }
  }

  if (params.options.enrich && !enrichment) {
    warnings.push('Enrichment requested but unavailable (missing OPENAI_API_KEY or API failure).');
  }

  return {
    plans,
    warnings,
    suggestions,
    recommendedCuratedSkills: curatedSkills,
    registryAutoAdded,
    registryCandidates: analysis.registryCandidates,
    registryWarnings,
  };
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

async function runInstaller(scriptPath: string, skillName: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      'python3',
      [scriptPath, '--repo', 'openai/skills', '--path', `skills/.curated/${skillName}`, '--method', 'git'],
      { stdio: 'inherit' },
    );
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`Failed to install curated skill "${skillName}" (exit code ${code ?? -1}).`));
    });
  });
}

async function maybeInstallCuratedSkills(params: {
  include: Array<'mcp' | 'agents' | 'skills'>;
  options: CliOptions;
  recommendedSkills: string[];
}): Promise<string[]> {
  if (!params.include.includes('skills') || params.options.dryRun || params.recommendedSkills.length === 0) {
    return [];
  }
  const isInteractive = process.stdin.isTTY === true;
  if (!isInteractive) {
    return [];
  }

  const codexSkillsDir = path.join(codexHome(), 'skills');
  const toInstall: string[] = [];
  for (const skillName of params.recommendedSkills) {
    if (!(await pathExists(path.join(codexSkillsDir, skillName)))) {
      toInstall.push(skillName);
    }
  }
  if (toInstall.length === 0) {
    return [];
  }

  const approved = await confirmYesNo(
    `Install recommended curated skills now (${toInstall.join(', ')}) via skill-installer?`,
  );
  if (!approved) {
    return [];
  }

  const scriptPath = path.join(
    codexHome(),
    'skills',
    '.system',
    'skill-installer',
    'scripts',
    'install-skill-from-github.py',
  );
  if (!(await pathExists(scriptPath))) {
    throw new Error(`Skill installer script not found: ${scriptPath}`);
  }

  const installed: string[] = [];
  for (const skillName of toInstall) {
    await runInstaller(scriptPath, skillName);
    installed.push(skillName);
  }
  return installed;
}

export async function runGeneration(params: {
  root: string;
  include: Array<'mcp' | 'agents' | 'skills'>;
  options: CliOptions;
}): Promise<number> {
  try {
    const prepared = await preparePlans(params);
    const writeResult = await applyPlans(prepared.plans, {
      dryRun: params.options.dryRun,
      force: params.options.force,
      isInteractive: process.stdin.isTTY === true,
    });

    const result: RunResult = {
      plans: [...writeResult.applied, ...writeResult.skipped],
      warnings: prepared.warnings,
      suggestions: prepared.suggestions,
      partial: writeResult.skipped.length > 0 || prepared.warnings.length > 0,
      registryAutoAdded: prepared.registryAutoAdded,
      registryCandidates: prepared.registryCandidates,
      registryWarnings: prepared.registryWarnings,
    };

    const installedSkills = await maybeInstallCuratedSkills({
      include: params.include,
      options: params.options,
      recommendedSkills: prepared.recommendedCuratedSkills,
    });
    if (installedSkills.length > 0) {
      result.suggestions.push(`Installed curated skills: ${installedSkills.join(', ')}`);
      result.suggestions.push('Restart Codex to pick up new skills.');
    }

    outputRunResult(result, params.options.format);

    if (writeResult.conflict) {
      console.error('Conflicts found in non-interactive mode. Re-run with --force to overwrite existing files.');
      return EXIT_CODES.WRITE_CONFLICT;
    }

    if (result.partial) {
      return EXIT_CODES.PARTIAL_SUCCESS;
    }

    return EXIT_CODES.SUCCESS;
  } catch (error) {
    console.error((error as Error).message);
    return EXIT_CODES.RUNTIME_ERROR;
  }
}
