import type {
  AnalysisResult,
  AutopilotRunResult,
  AutomationSuggestResult,
  GenerationPlan,
  OutputFormat,
  RunResult,
} from '../types/models.js';

export function logInfo(message: string): void {
  console.log(message);
}

export function logWarn(message: string): void {
  console.warn(`[warn] ${message}`);
}

export function logError(message: string): void {
  console.error(`[error] ${message}`);
}

export function renderAnalysisSummary(analysis: AnalysisResult): string {
  const lines: string[] = [];
  lines.push(`Project: ${analysis.repo.projectName}`);
  lines.push(`Root: ${analysis.repo.root}`);
  lines.push(`Monorepo: ${analysis.repo.monorepo ? 'yes' : 'no'}`);
  lines.push(`Package manager: ${analysis.repo.packageManager}`);
  lines.push(`Tech count: ${analysis.techs.length}`);
  lines.push(`Dependencies: ${analysis.dependencies.length}`);
  lines.push(`MCP matches: ${analysis.mcpMatches.length}`);
  lines.push(`Registry suggestions: ${analysis.registrySuggestions.length}`);
  lines.push(`Registry candidates: ${analysis.registryCandidates.length}`);
  return lines.join('\n');
}

export function renderPlan(plans: GenerationPlan[]): string {
  if (plans.length === 0) {
    return 'No files planned.';
  }

  const lines: string[] = [];
  for (const plan of plans) {
    lines.push(`${plan.action.toUpperCase()} ${plan.filePath} (#${plan.contentHash})`);
  }
  return lines.join('\n');
}

export function outputRunResult(result: RunResult, format: OutputFormat): void {
  if (format === 'json') {
    console.log(
      JSON.stringify(
        {
          partial: result.partial,
          warnings: result.warnings,
          suggestions: result.suggestions,
          autoAddedRegistryServers: result.registryAutoAdded ?? [],
          registryCandidates: result.registryCandidates ?? [],
          registryWarnings: result.registryWarnings ?? [],
          plans: result.plans.map((plan) => ({
            filePath: plan.filePath,
            action: plan.action,
            exists: plan.exists,
            contentHash: plan.contentHash,
          })),
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(renderPlan(result.plans));
  if (result.warnings.length > 0) {
    console.log('\nWarnings:');
    for (const warning of result.warnings) {
      console.log(`- ${warning}`);
    }
  }
  if ((result.registryAutoAdded ?? []).length > 0) {
    console.log('\nAuto-added registry servers:');
    for (const item of result.registryAutoAdded ?? []) {
      console.log(`- ${item}`);
    }
  }
  if (result.suggestions.length > 0) {
    console.log('\nSuggestions:');
    for (const suggestion of result.suggestions) {
      console.log(`- ${suggestion}`);
    }
  }
}

export function outputAutomationsResult(result: AutomationSuggestResult, format: OutputFormat): void {
  if (format === 'json') {
    console.log(
      JSON.stringify(
        {
          partial: result.partial,
          warnings: result.warnings,
          dataSource: result.dataSource,
          fallbackUsed: result.fallbackUsed ?? false,
          sourceBreakdown: result.sourceBreakdown,
          applied: result.applied,
          skipped: result.skipped,
          suggestions: result.suggestions,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (result.suggestions.length === 0) {
    console.log('No automation suggestions.');
  } else {
    if (result.dataSource) {
      console.log(`Data source: ${result.dataSource}`);
    }
    if (result.sourceBreakdown) {
      console.log(
        `Source breakdown: automations=${result.sourceBreakdown.automations}, threads=${result.sourceBreakdown.threads}${result.fallbackUsed ? ' (fallback used)' : ''}`,
      );
    }
    console.log('Automation suggestions:');
    for (const suggestion of result.suggestions) {
      const target = suggestion.action === 'update' ? `update:${suggestion.automationId ?? 'unknown'}` : 'create';
      console.log(
        `- ${suggestion.name} (${target}) confidence=${suggestion.confidence.toFixed(3)} threads=${suggestion.evidence.threadCount}`,
      );
    }
  }

  if (result.applied.length > 0) {
    console.log('\nApplied:');
    for (const item of result.applied) {
      console.log(`- ${item.action} ${item.automationId} -> ${item.filePath}`);
    }
  }

  if (result.skipped.length > 0) {
    console.log('\nSkipped:');
    for (const item of result.skipped) {
      console.log(`- ${item.name} (${item.reason})`);
    }
  }

  if (result.warnings.length > 0) {
    console.log('\nWarnings:');
    for (const warning of result.warnings) {
      console.log(`- ${warning}`);
    }
  }
}

export function outputAutopilotResult(result: AutopilotRunResult, format: OutputFormat): void {
  if (format === 'json') {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(`Autopilot schema: ${result.schemaVersion}`);
  console.log(result.summary);
  console.log(`Detected changes: ${result.detected.changes.length}`);
  console.log(`Applied by policy: ${result.proposed.appliedByPolicy.length}`);
  console.log(`Skipped by policy: ${result.proposed.skippedByPolicy.length}`);
  console.log(`Applied writes: ${result.applied.length}`);
  console.log(`Skipped writes: ${result.skipped.length}`);
  if (result.exec) {
    console.log(`Exec command: ${result.exec.command} (exit=${result.exec.code})`);
  }

  if (result.warnings.length > 0) {
    console.log('\nWarnings:');
    for (const warning of result.warnings) {
      console.log(`- ${warning}`);
    }
  }
  if (result.proposed.skippedByPolicy.length > 0) {
    console.log('\nPolicy Skips:');
    for (const item of result.proposed.skippedByPolicy) {
      console.log(`- ${item.filePath} (${item.category}: ${item.reason})`);
    }
  }
  if (result.rollback.attempted) {
    console.log(
      `\nRollback attempted: ${result.rollback.applied ? 'success' : 'partial'} restored=${result.rollback.restoredPaths.length}`,
    );
  }
}
