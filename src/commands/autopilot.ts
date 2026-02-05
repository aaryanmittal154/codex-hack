import path from 'node:path';
import { spawn } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { analyzeCodebase } from '../analyzers/index.js';
import { AUTOMATION_SUGGESTER_DEFAULTS, suggestAutomations } from '../analyzers/automation-suggester.js';
import { generateAgentDocs } from '../generators/agents-md.js';
import { generateCodexConfigResult } from '../generators/codex-config.js';
import { generateMcpConfigResult } from '../generators/mcp-config.js';
import { generateSkills } from '../generators/skills-writer.js';
import { EXIT_CODES } from '../types/exit-codes.js';
import type { AutopilotCliOptions, AutopilotRunResult, ChangeSet, ChangeCategory, ThreadSignal } from '../types/models.js';
import { loadAutomationData } from '../utils/codex-data-provider.js';
import { applyPlans, fileExists, readTextIfExists, stableHash, toPlan } from '../utils/fs.js';
import { outputAutopilotResult, renderAnalysisSummary } from '../utils/logger.js';
import { maybeEnrich } from '../utils/enrichment.js';
import { recommendedCuratedSkills } from '../utils/skill.js';

function codexHome(): string {
  return process.env.CODEX_HOME || path.join(process.env.HOME || '', '.codex');
}

function normalize(value: string): string {
  return value.replaceAll('\\', '/').replace(/\/+$/g, '');
}

function isWithinRoot(cwd: string | undefined, root: string): boolean {
  if (!cwd) {
    return false;
  }
  const normalizedCwd = normalize(cwd);
  const normalizedRoot = normalize(root);
  return normalizedCwd === normalizedRoot || normalizedCwd.startsWith(`${normalizedRoot}/`);
}

function filterSignalsByScope(signals: ThreadSignal[], root: string, scope: AutopilotCliOptions['threadScope']): ThreadSignal[] {
  if (scope === 'workspace') {
    return signals.filter((signal) => isWithinRoot(signal.cwd, root));
  }
  return signals;
}

function escapeTomlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\"/g, '\\"').replace(/\n/g, '\\n');
}

function toRrule(value: string): string {
  return value.startsWith('RRULE:') ? value : `RRULE:${value}`;
}

function renderAutomationToml(record: {
  id: string;
  name: string;
  prompt: string;
  status: 'ACTIVE' | 'PAUSED';
  rrule: string;
  cwds: string[];
  createdAt: number;
  updatedAt: number;
}): string {
  const sortedCwds = [...record.cwds].sort((a, b) => a.localeCompare(b));
  const cwds = sortedCwds.map((cwd) => `"${escapeTomlString(cwd)}"`).join(', ');
  return [
    'version = 1',
    `id = "${escapeTomlString(record.id)}"`,
    `name = "${escapeTomlString(record.name)}"`,
    `prompt = "${escapeTomlString(record.prompt)}"`,
    `status = "${record.status}"`,
    `rrule = "${escapeTomlString(toRrule(record.rrule))}"`,
    `cwds = [${cwds}]`,
    `created_at = ${Math.max(0, Math.floor(record.createdAt))}`,
    `updated_at = ${Math.max(0, Math.floor(record.updatedAt))}`,
    '',
  ].join('\n');
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
  return slug.length > 0 ? slug : 'automation';
}

function buildAutomationId(name: string, prompt: string, cwds: string[]): string {
  const base = slugify(name);
  const hash = stableHash([name, prompt, ...cwds.sort((a, b) => a.localeCompare(b))].join('|'));
  return `${base}-${hash.slice(0, 6)}`;
}

function toChangeSet(plan: ReturnType<typeof toPlan>, category: ChangeCategory, risk: ChangeSet['risk'], reason: string): ChangeSet {
  return {
    ...plan,
    category,
    risk,
    reason,
  };
}

function includeByMode(mode: AutopilotCliOptions['mode'], category: ChangeCategory): boolean {
  if (mode === 'assist') {
    return false;
  }
  if (mode === 'guarded') {
    return category === 'agents' || category === 'skills';
  }
  return true;
}

function buildSummaryParagraph(params: {
  mode: AutopilotCliOptions['mode'];
  totalDetected: number;
  appliedByPolicy: number;
  policySkipped: number;
  writesApplied: number;
  writesSkipped: number;
  warnings: number;
  execCode?: number;
  rollbackAttempted: boolean;
  rollbackApplied: boolean;
}): string {
  const execText =
    params.execCode === undefined ? 'No post-run command was executed.' : `Post-run command exited with code ${params.execCode}.`;
  const rollbackText = params.rollbackAttempted
    ? params.rollbackApplied
      ? 'Rollback was attempted and completed successfully.'
      : 'Rollback was attempted but completed with warnings.'
    : 'No rollback was needed.';
  return `Autopilot ran in ${params.mode} mode and detected ${params.totalDetected} total changes; policy selected ${params.appliedByPolicy} for apply and skipped ${params.policySkipped}. The run wrote ${params.writesApplied} changes and skipped ${params.writesSkipped} due to conflicts/policy, emitted ${params.warnings} warnings, and ${execText} ${rollbackText}`;
}

async function runExecCommand(command: string, cwd: string): Promise<number> {
  return new Promise<number>((resolve) => {
    const child = spawn(command, { cwd, shell: true, stdio: 'inherit' });
    child.on('error', () => resolve(1));
    child.on('close', (code) => resolve(code ?? 1));
  });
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

export async function runAutopilot(pathArg: string, options: AutopilotCliOptions): Promise<number> {
  try {
    const root = path.resolve(pathArg);
    const analysis = await analyzeCodebase(root, { verbose: options.verbose });
    const enrichment = await maybeEnrich(options.enrich, analysis);
    if (options.verbose) {
      console.log(renderAnalysisSummary(analysis));
    }

    const warnings: string[] = [];
    const suggestions: string[] = [];
    const changes: ChangeSet[] = [];
    if (options.enrich && !enrichment) {
      warnings.push('Enrichment requested but unavailable (missing OPENAI_API_KEY or API failure).');
    }

    const curatedSkills = recommendedCuratedSkills(analysis);
    const codexSkillsRoot = path.join(codexHome(), 'skills');
    const missingCuratedSkills: string[] = [];
    for (const skillName of curatedSkills) {
      if (!(await fileExists(path.join(codexSkillsRoot, skillName)))) {
        missingCuratedSkills.push(skillName);
      }
    }
    if (missingCuratedSkills.length > 0) {
      suggestions.push(...missingCuratedSkills.map((skillName) => `skills:missing_curated:${skillName}`));
      if (options.mode === 'full' && !options.preflightOnly) {
        const scriptPath = path.join(
          codexHome(),
          'skills',
          '.system',
          'skill-installer',
          'scripts',
          'install-skill-from-github.py',
        );
        if (!(await fileExists(scriptPath))) {
          warnings.push(`missing_source: skill_installer_script_not_found:${scriptPath}`);
        } else {
          for (const skillName of missingCuratedSkills) {
            try {
              await runInstaller(scriptPath, skillName);
              suggestions.push(`skills:installed_curated:${skillName}`);
            } catch (error) {
              warnings.push(`skill_install_failed:${skillName}:${(error as Error).message}`);
            }
          }
        }
      }
    }

    if (options.mcpTarget === 'repo' || options.mcpTarget === 'both') {
      const filePath = path.join(root, '.mcp.json');
      const mcpResult = generateMcpConfigResult(analysis);
      warnings.push(...mcpResult.warnings);
      suggestions.push(...mcpResult.autoAddedRegistryServers.map((line) => `mcp:auto-added:${line}`));
      changes.push(toChangeSet(toPlan(filePath, await fileExists(filePath), mcpResult.content), 'mcp-repo', 'medium', 'sync_repo_mcp'));
    }

    if (options.mcpTarget === 'codex' || options.mcpTarget === 'both') {
      const configPath = path.join(codexHome(), 'config.toml');
      const existingToml = await readTextIfExists(configPath);
      const codexConfig = generateCodexConfigResult({ existingToml, analysis });
      warnings.push(...codexConfig.warnings);
      if (codexConfig.driftDetected) {
        warnings.push('drift: codex_config_mcp_section_updated');
      }
      changes.push(toChangeSet(toPlan(configPath, await fileExists(configPath), codexConfig.content), 'mcp-codex', 'medium', 'sync_codex_mcp'));
    }

    for (const doc of generateAgentDocs(analysis, enrichment)) {
      const filePath = path.join(root, doc.path);
      changes.push(toChangeSet(toPlan(filePath, await fileExists(filePath), doc.content), 'agents', 'low', 'sync_agents_docs'));
    }

    const skills = await generateSkills(analysis, enrichment, {
      layout: options.skillLayout,
      bundle: options.skillBundle,
      withAgentsMetadata:
        options.withAgentsMetadata ??
        (options.skillLayout === 'codex' || options.skillLayout === 'agents' || options.skillLayout === 'dual'),
    });
    for (const skill of skills) {
      const filePath = path.join(root, skill.path);
      changes.push(toChangeSet(toPlan(filePath, await fileExists(filePath), skill.content), 'skills', 'low', 'sync_repo_skills'));
    }

    const automationSource = options.threadScope === 'team' ? 'app-server' : 'hybrid';
    const automationData = await loadAutomationData({
      source: automationSource,
      threadsLimit: options.threadsLimit,
      appServerTimeoutMs: options.appServerTimeoutMs,
    });
    warnings.push(...automationData.warnings);
    const scopedSignals = filterSignalsByScope(automationData.threadSignals, root, options.threadScope);
    if (options.threadScope === 'workspace' && scopedSignals.length === 0 && automationData.threadSignals.length > 0) {
      warnings.push('missing_source: workspace_thread_signals_empty');
    }

    const minConfidence = options.minConfidence ?? AUTOMATION_SUGGESTER_DEFAULTS.minConfidence;
    const automationSuggestions = suggestAutomations({
      automations: automationData.automations,
      threadSignals: scopedSignals,
      includeBodyFallback: options.includeBodyFallback,
      maxSuggestions: options.maxSuggestions,
      minConfidence,
    }).filter((item) => item.confidence >= minConfidence);

    const automationChangeByPath = new Map<string, { change: ChangeSet; confidence: number }>();
    const existingById = new Map(automationData.automations.map((item) => [item.id, item]));
    for (const item of automationSuggestions) {
      const automationId = item.automationId ?? buildAutomationId(item.name, item.prompt, item.cwds);
      const filePath = path.join(codexHome(), 'automations', automationId, 'automation.toml');
      const existing = existingById.get(automationId);
      const now = Date.now();
      const content = renderAutomationToml({
        id: automationId,
        name: item.name,
        prompt: item.prompt,
        status: 'ACTIVE',
        rrule: item.rrule,
        cwds: item.cwds,
        createdAt: existing?.createdAt && existing.createdAt > 0 ? existing.createdAt : now,
        updatedAt: now,
      });
      const nextChange = toChangeSet(toPlan(filePath, await fileExists(filePath), content), 'automation', 'high', 'sync_automation');
      const previous = automationChangeByPath.get(filePath);
      if (!previous || item.confidence > previous.confidence) {
        automationChangeByPath.set(filePath, { change: nextChange, confidence: item.confidence });
      }
    }
    for (const value of automationChangeByPath.values()) {
      changes.push(value.change);
    }

    changes.sort((a, b) => a.filePath.localeCompare(b.filePath));

    const appliedByPolicy = changes.filter((change) => includeByMode(options.mode, change.category));
    const skippedByPolicy = changes
      .filter((change) => !includeByMode(options.mode, change.category))
      .map((change) => ({ filePath: change.filePath, category: change.category, reason: 'policy_mode_blocked' as const }));

    const shouldWrite = !options.preflightOnly && options.mode !== 'assist';
    const backups = new Map<string, string | null>();
    for (const change of appliedByPolicy) {
      backups.set(change.filePath, await readTextIfExists(change.filePath));
    }

    const writeResult = shouldWrite
      ? await applyPlans(appliedByPolicy, {
          dryRun: false,
          force: options.force,
          // Autopilot is intentionally non-interactive; no y/n prompts.
          isInteractive: false,
        })
      : { applied: [] as ChangeSet[], skipped: [] as ChangeSet[], conflict: false };

    const applied = writeResult.applied.map((plan) => {
      const found = appliedByPolicy.find((change) => change.filePath === plan.filePath);
      return {
        filePath: plan.filePath,
        action: plan.action,
        category: found?.category ?? 'skills',
      };
    });
    const skipped = writeResult.skipped.map((plan) => {
      const found = appliedByPolicy.find((change) => change.filePath === plan.filePath);
      return {
        filePath: plan.filePath,
        action: plan.action,
        category: found?.category ?? 'skills',
        reason: plan.action === 'conflict' ? 'conflict' : 'skipped',
      };
    });

    let execCode: number | undefined;
    if (options.exec && !options.preflightOnly && !writeResult.conflict) {
      execCode = await runExecCommand(options.exec, root);
    }

    const rollbackWarnings: string[] = [];
    let rollbackApplied = false;
    const restoredPaths: string[] = [];
    if (execCode !== undefined && execCode !== 0 && options.rollbackOnFailure) {
      for (const item of applied) {
        const previous = backups.get(item.filePath);
        try {
          if (previous === null || previous === undefined) {
            await rm(item.filePath, { force: true });
          } else {
            await writeFile(item.filePath, previous, 'utf8');
          }
          restoredPaths.push(item.filePath);
        } catch (error) {
          rollbackWarnings.push(`rollback_failed:${item.filePath}:${(error as Error).message}`);
        }
      }
      rollbackApplied = rollbackWarnings.length === 0;
    }

    const result: AutopilotRunResult = {
      schemaVersion: 'autopilot.v1',
      summary: buildSummaryParagraph({
        mode: options.mode,
        totalDetected: changes.length,
        appliedByPolicy: appliedByPolicy.length,
        policySkipped: skippedByPolicy.length,
        writesApplied: applied.length,
        writesSkipped: skipped.length,
        warnings: [...new Set(warnings)].length,
        execCode,
        rollbackAttempted: execCode !== undefined && execCode !== 0 && options.rollbackOnFailure,
        rollbackApplied,
      }),
      partial: warnings.length > 0 || skipped.length > 0 || skippedByPolicy.length > 0,
      warnings: [...new Set(warnings)],
      detected: {
        changes,
        suggestions,
      },
      proposed: {
        mode: options.mode,
        appliedByPolicy,
        skippedByPolicy,
      },
      applied,
      skipped,
      rollback: {
        attempted: execCode !== undefined && execCode !== 0 && options.rollbackOnFailure,
        applied: rollbackApplied,
        restoredPaths,
        warnings: rollbackWarnings,
      },
      exec: execCode !== undefined ? { command: options.exec ?? '', code: execCode } : undefined,
    };

    outputAutopilotResult(result, options.format);

    if (writeResult.conflict) {
      return EXIT_CODES.WRITE_CONFLICT;
    }
    if (execCode !== undefined && execCode !== 0) {
      return EXIT_CODES.RUNTIME_ERROR;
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
