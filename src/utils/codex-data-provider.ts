import {
  checkAppServerHealth,
  listThreadsViaAppServer,
  readThreadViaAppServer,
} from './codex-app-server.js';
import {
  loadCodexLocalAutomations,
  loadCodexLocalThreadSignals,
} from './codex-local.js';
import type {
  AutomationDataLoadResult,
  AutomationDataProvider,
  AutomationDataSource,
  ThreadSignal,
} from '../types/models.js';

class LocalProvider implements AutomationDataProvider {
  constructor(private readonly threadsLimit: number) {}

  async loadAutomations(): Promise<{ automations: AutomationDataLoadResult['automations']; warnings: string[] }> {
    return loadCodexLocalAutomations();
  }

  async loadThreadSignals(): Promise<{ threadSignals: ThreadSignal[]; warnings: string[] }> {
    return loadCodexLocalThreadSignals({ threadsLimit: this.threadsLimit });
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; warnings: string[] }> {
    const start = Date.now();
    const [automations, signals] = await Promise.all([
      this.loadAutomations(),
      this.loadThreadSignals(),
    ]);
    return {
      ok: automations.automations.length > 0 || signals.threadSignals.length > 0,
      latencyMs: Math.max(0, Date.now() - start),
      warnings: [...automations.warnings, ...signals.warnings],
    };
  }
}

class AppServerProvider implements AutomationDataProvider {
  constructor(
    private readonly threadsLimit: number,
    private readonly timeoutMs: number,
  ) {}

  async loadAutomations(): Promise<{ automations: AutomationDataLoadResult['automations']; warnings: string[] }> {
    const local = await loadCodexLocalAutomations();
    return {
      automations: local.automations,
      warnings: local.warnings,
    };
  }

  async loadThreadSignals(): Promise<{ threadSignals: ThreadSignal[]; warnings: string[] }> {
    const listed = await listThreadsViaAppServer({
      limit: this.threadsLimit,
      archived: true,
      timeoutMs: this.timeoutMs,
    });

    const warnings = [...listed.warnings];
    if (listed.items.length === 0) {
      warnings.push('missing_source: app_server_threads_empty');
      return { threadSignals: [], warnings };
    }

    const signals: ThreadSignal[] = [];
    for (const item of listed.items) {
      const read = await readThreadViaAppServer({ id: item.id, timeoutMs: this.timeoutMs });
      warnings.push(...read.warnings);
      if (read.signal) {
        signals.push(read.signal);
      }
    }

    const normalized = signals
      .sort((left, right) => {
        if (right.updatedAt !== left.updatedAt) {
          return right.updatedAt - left.updatedAt;
        }
        return (left.threadId || '').localeCompare(right.threadId || '');
      })
      .slice(0, this.threadsLimit);

    return {
      threadSignals: normalized,
      warnings,
    };
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; warnings: string[] }> {
    return checkAppServerHealth({ timeoutMs: this.timeoutMs });
  }
}

export function getAutomationDataProvider(params: {
  source: AutomationDataSource;
  threadsLimit: number;
  appServerTimeoutMs?: number;
}): AutomationDataProvider {
  const timeoutMs = params.appServerTimeoutMs ?? 5000;
  if (params.source === 'app-server') {
    return new AppServerProvider(params.threadsLimit, timeoutMs);
  }
  return new LocalProvider(params.threadsLimit);
}

export async function loadAutomationData(params: {
  source: AutomationDataSource;
  threadsLimit: number;
  appServerTimeoutMs?: number;
}): Promise<AutomationDataLoadResult> {
  const primary = getAutomationDataProvider(params);
  const auto = await primary.loadAutomations();
  const threads = await primary.loadThreadSignals();

  const warnings = [...auto.warnings, ...threads.warnings];

  if (params.source === 'local') {
    const noData = auto.automations.length === 0 && threads.threadSignals.length === 0;
    return {
      automations: auto.automations,
      threadSignals: threads.threadSignals,
      warnings: noData ? [...warnings, 'missing_source: no_data_sources_available'] : warnings,
      sourceBreakdown: { automations: 'local', threads: 'local' },
      fallbackUsed: false,
    };
  }

  if (params.source === 'app-server') {
    const noData = auto.automations.length === 0 && threads.threadSignals.length === 0;
    return {
      automations: auto.automations,
      threadSignals: threads.threadSignals,
      warnings: noData ? [...warnings, 'missing_source: no_data_sources_available'] : warnings,
      sourceBreakdown: {
        automations: 'local',
        threads: 'app-server',
      },
      fallbackUsed: false,
    };
  }

  const appServerProvider = new AppServerProvider(params.threadsLimit, params.appServerTimeoutMs ?? 5000);
  const appServerThreads = await appServerProvider.loadThreadSignals();
  if (appServerThreads.threadSignals.length > 0) {
    return {
      automations: auto.automations,
      threadSignals: appServerThreads.threadSignals,
      warnings: [...auto.warnings, ...appServerThreads.warnings],
      sourceBreakdown: {
        automations: 'local',
        threads: 'app-server',
      },
      fallbackUsed: false,
    };
  }

  const localThreads = await loadCodexLocalThreadSignals({ threadsLimit: params.threadsLimit });
  const noData = auto.automations.length === 0 && localThreads.threadSignals.length === 0;
  return {
    automations: auto.automations,
    threadSignals: localThreads.threadSignals,
    warnings: [
      ...auto.warnings,
      ...appServerThreads.warnings,
      ...localThreads.warnings,
      'fallback:threads_local',
      ...(noData ? ['missing_source: no_data_sources_available'] : []),
    ],
    sourceBreakdown: {
      automations: 'local',
      threads: localThreads.threadSignals.length > 0 ? 'local' : 'none',
    },
    fallbackUsed: true,
  };
}
