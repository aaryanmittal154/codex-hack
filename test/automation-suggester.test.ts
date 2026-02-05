import { describe, expect, it } from 'vitest';
import { suggestAutomations } from '../src/analyzers/automation-suggester.js';
import type { AutomationRecord, ThreadSignal } from '../src/types/models.js';

function signal(input: Partial<ThreadSignal>): ThreadSignal {
  const now = Date.now();
  return {
    source: 'inbox_items',
    createdAt: now,
    updatedAt: now,
    ...input,
  };
}

describe('automation-suggester', () => {
  it('produces deterministic create suggestions for repeated signals', () => {
    const threads: ThreadSignal[] = [
      signal({ title: 'CI failing on main', cwd: '/repo/app', updatedAt: Date.now() - 1000 }),
      signal({ title: 'Fix CI failures', cwd: '/repo/app', updatedAt: Date.now() - 2000 }),
      signal({ title: 'Test flake in CI', cwd: '/repo/app', updatedAt: Date.now() - 3000 }),
    ];

    const suggestions = suggestAutomations({ automations: [], threadSignals: threads, maxSuggestions: 5 });

    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions[0]?.action).toBe('create');
    expect(suggestions[0]?.name).toBe('Weekly Engineering Summary');
    expect(suggestions[0]?.reasonCodes).toContain('eligible_apply');
  });

  it('maps to update when an existing automation closely matches', () => {
    const existing: AutomationRecord[] = [
      {
        id: 'weekly-eng-summary',
        name: 'Weekly Engineering Summary',
        prompt: 'Review latest failing CI/test signals, summarize root causes, and propose minimal fix steps.',
        status: 'ACTIVE',
        rrule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0',
        cwds: ['/repo/app'],
        createdAt: 0,
        updatedAt: 0,
      },
    ];

    const suggestions = suggestAutomations({
      automations: existing,
      threadSignals: [
        signal({ title: 'CI failing on main', cwd: '/repo/app' }),
        signal({ title: 'Test failures', cwd: '/repo/app' }),
      ],
      maxSuggestions: 5,
    });

    expect(suggestions[0]?.action).toBe('update');
    expect(suggestions[0]?.automationId).toBe('weekly-eng-summary');
  });

  it('can still map to update for legacy Daily CI Triage when similarity is high', () => {
    const existing: AutomationRecord[] = [
      {
        id: 'daily-ci',
        name: 'Daily CI Triage',
        prompt: 'Review latest failing CI/test signals, summarize root causes, and propose minimal fix steps.',
        status: 'ACTIVE',
        rrule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0',
        cwds: ['/repo/app'],
        createdAt: 0,
        updatedAt: 0,
      },
    ];

    const suggestions = suggestAutomations({
      automations: existing,
      threadSignals: [
        signal({ title: 'CI failing on main', cwd: '/repo/app' }),
        signal({ title: 'Test failures', cwd: '/repo/app' }),
      ],
      maxSuggestions: 5,
    });

    expect(suggestions[0]?.name).toBe('Weekly Engineering Summary');
    expect(suggestions[0]?.action).toBe('update');
    expect(suggestions[0]?.automationId).toBe('daily-ci');
  });

  it('can use body fallback to classify ambiguous metadata', () => {
    const signalNow = signal({
      title: 'Weekly follow-up',
      summary: 'Need a recurring check',
      archivedUserMessage: 'Please scan dependency upgrades and security advisories',
      archivedAssistantMessage: 'I will check deps and risks',
    });

    const withoutFallback = suggestAutomations({
      automations: [],
      threadSignals: [signalNow],
      includeBodyFallback: false,
      maxSuggestions: 5,
    });

    const withFallback = suggestAutomations({
      automations: [],
      threadSignals: [signalNow],
      includeBodyFallback: true,
      maxSuggestions: 5,
    });

    expect(withoutFallback[0]?.reasonCodes[0]).toBe('general_pattern');
    expect(withFallback[0]?.reasonCodes[0]).toContain('action_');
    expect(withFallback[0]?.reasonCodes[0]).not.toBe('general_pattern');
  });
});
