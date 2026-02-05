import path from 'node:path';
import { fileExists, toPlan, applyPlans, confirmYesNo } from '../utils/fs.js';
import { EXIT_CODES } from '../types/exit-codes.js';
import { outputAutomationsResult } from '../utils/logger.js';
import { AUTOMATION_SUGGESTER_DEFAULTS, suggestAutomations } from '../analyzers/automation-suggester.js';
import { stableHash } from '../utils/fs.js';
import { loadAutomationData } from '../utils/codex-data-provider.js';
import type {
  AutomationRecord,
  AutomationSkippedChange,
  AutomationSuggestResult,
  AutomationsCliOptions,
} from '../types/models.js';

function codexHome(): string {
  return process.env.CODEX_HOME || path.join(process.env.HOME || '', '.codex');
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
  return slug.length > 0 ? slug : 'automation';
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
  status: AutomationRecord['status'];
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

function buildAutomationId(name: string, prompt: string, cwds: string[]): string {
  const base = slugify(name);
  const hash = stableHash([name, prompt, ...cwds.sort((a, b) => a.localeCompare(b))].join('|'));
  return `${base}-${hash.slice(0, 6)}`;
}

function suggestionToId(existingId: string | undefined, name: string, prompt: string, cwds: string[]): string {
  return existingId ?? buildAutomationId(name, prompt, cwds);
}

function toSkipped(name: string, reason: string, automationId?: string): AutomationSkippedChange {
  return {
    action: automationId ? 'update' : 'create',
    automationId,
    name,
    reason,
  };
}

export async function runAutomations(pathArg: string, options: AutomationsCliOptions): Promise<number> {
  try {
    void pathArg;
    const artifacts = await loadAutomationData({
      source: options.dataSource,
      threadsLimit: options.threadsLimit,
      appServerTimeoutMs: options.appServerTimeoutMs,
    });
    const suggestions = suggestAutomations({
      automations: artifacts.automations,
      threadSignals: artifacts.threadSignals,
      maxSuggestions: options.maxSuggestions,
      minConfidence: options.minConfidence ?? AUTOMATION_SUGGESTER_DEFAULTS.minConfidence,
      includeBodyFallback: options.includeBodyFallback,
    });

    const warnings = [...artifacts.warnings];
    const skipped: AutomationSkippedChange[] = [];
    const applied: AutomationSuggestResult['applied'] = [];

    const minConfidence = options.minConfidence ?? AUTOMATION_SUGGESTER_DEFAULTS.minConfidence;
    const eligible = suggestions.filter((suggestion) => suggestion.confidence >= minConfidence);
    for (const suggestion of suggestions) {
      if (suggestion.confidence < minConfidence) {
        skipped.push(toSkipped(suggestion.name, 'skipped_low_confidence', suggestion.automationId));
      }
    }

    if (options.apply) {
      if (!process.stdin.isTTY) {
        warnings.push('conflict: apply_requested_in_non_interactive_mode');
        for (const suggestion of eligible) {
          skipped.push(toSkipped(suggestion.name, 'non_interactive_apply_blocked', suggestion.automationId));
        }
      } else if (eligible.length > 0) {
        const approved = await confirmYesNo(`Apply ${eligible.length} automation suggestion(s) to local Codex automations?`);
        if (!approved) {
          for (const suggestion of eligible) {
            skipped.push(toSkipped(suggestion.name, 'user_declined_apply', suggestion.automationId));
          }
        } else {
          const plans = [];
          const targets: Array<{ id: string; name: string; action: 'create' | 'update'; filePath: string }> = [];
          const existingById = new Map(artifacts.automations.map((item) => [item.id, item]));

          for (const suggestion of eligible) {
            const id = suggestionToId(suggestion.automationId, suggestion.name, suggestion.prompt, suggestion.cwds);
            const filePath = path.join(codexHome(), 'automations', id, 'automation.toml');
            const existing = existingById.get(id);
            const now = Date.now();
            const content = renderAutomationToml({
              id,
              name: suggestion.name,
              prompt: suggestion.prompt,
              status: 'ACTIVE',
              rrule: suggestion.rrule,
              cwds: suggestion.cwds,
              createdAt: existing?.createdAt && existing.createdAt > 0 ? existing.createdAt : now,
              updatedAt: now,
            });
            plans.push(toPlan(filePath, await fileExists(filePath), content));
            targets.push({
              id,
              name: suggestion.name,
              action: suggestion.action,
              filePath,
            });
          }

          const writeResult = await applyPlans(plans, {
            dryRun: false,
            force: options.force,
            isInteractive: process.stdin.isTTY === true,
          });

          for (const plan of writeResult.applied) {
            const target = targets.find((item) => item.filePath === plan.filePath);
            if (!target) {
              continue;
            }
            applied.push({
              action: target.action,
              automationId: target.id,
              filePath: target.filePath,
            });
          }

          for (const plan of writeResult.skipped) {
            const target = targets.find((item) => item.filePath === plan.filePath);
            if (!target) {
              continue;
            }
            skipped.push({
              action: target.action,
              automationId: target.id,
              name: target.name,
              reason: plan.action === 'conflict' ? 'conflict' : 'skipped',
            });
          }

          const result: AutomationSuggestResult = {
            partial: warnings.length > 0 || skipped.length > 0,
            warnings,
            suggestions,
            applied,
            skipped,
            dataSource: options.dataSource,
            fallbackUsed: artifacts.fallbackUsed,
            sourceBreakdown: artifacts.sourceBreakdown,
          };

          outputAutomationsResult(result, options.format);

          if (writeResult.conflict) {
            return EXIT_CODES.WRITE_CONFLICT;
          }

          if (result.partial) {
            return EXIT_CODES.PARTIAL_SUCCESS;
          }

          return EXIT_CODES.SUCCESS;
        }
      }
    }

    const result: AutomationSuggestResult = {
      partial: warnings.length > 0 || skipped.length > 0,
      warnings,
      suggestions,
      applied,
      skipped,
      dataSource: options.dataSource,
      fallbackUsed: artifacts.fallbackUsed,
      sourceBreakdown: artifacts.sourceBreakdown,
    };

    outputAutomationsResult(result, options.format);

    if (result.partial) {
      return EXIT_CODES.PARTIAL_SUCCESS;
    }

    return EXIT_CODES.SUCCESS;
  } catch (error) {
    console.error((error as Error).message);
    return EXIT_CODES.RUNTIME_ERROR;
  }
}
