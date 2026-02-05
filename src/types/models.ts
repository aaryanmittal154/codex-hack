export type OutputFormat = 'text' | 'json';
export type SkillLayout = 'codex' | 'agents' | 'claude' | 'dual';
export type SkillBundle = 'minimal' | 'recommended' | 'full';
export type McpTarget = 'repo' | 'codex' | 'both';
export type AutopilotMode = 'full' | 'guarded' | 'assist';
export type ThreadScope = 'workspace' | 'all' | 'team';

export type CommandOrigin = 'package.json' | 'makefile' | 'justfile' | 'framework-default';

export interface CommandInfo {
  command: string;
  origin: CommandOrigin;
}

export interface CommandsResult {
  install?: CommandInfo;
  dev?: CommandInfo;
  test?: CommandInfo;
  singleTest?: CommandInfo;
  lintTypecheck?: CommandInfo;
  lintFix?: CommandInfo;
  build?: CommandInfo;
  rawScripts: Record<string, string>;
  makeTargets: string[];
  justTargets: string[];
}

export interface RepoMetadata {
  root: string;
  projectName: string;
  monorepo: boolean;
  packageManager: string;
}

export interface TechInfo {
  name: string;
  version?: string;
  type?: string;
}

export interface LanguageBreakdown {
  [language: string]: number;
}

export interface FrameworkHint {
  name: string;
  devCommand?: string;
  buildCommand?: string;
  outputDirectory?: string;
}

export interface RegistrySuggestion {
  dependency: string;
  query: string;
  serverName: string;
  packageIdentifier?: string;
  transport?: string;
  environmentVariables: Array<{ name: string; isSecret: boolean }>;
}

export interface RegistryCandidate {
  dependency: string;
  serverName: string;
  packageIdentifier?: string;
  transport?: string;
  environmentVariables: Array<{ name: string; isSecret: boolean }>;
  score: number;
  reasons: string[];
  config?: McpServerConfig;
}

export type McpServerConfig =
  | { type: 'stdio'; command: string; args: string[]; env?: Record<string, string> }
  | { type: 'http' | 'sse'; url: string; headers?: Record<string, string> };

export interface McpServerEntry {
  name: string;
  config: McpServerConfig;
  envVars?: string[];
  source: 'dependency' | 'file-pattern';
  matchedBy: string;
}

export interface AnalysisResult {
  repo: RepoMetadata;
  techs: TechInfo[];
  languages: LanguageBreakdown;
  frameworks: FrameworkHint[];
  commands: CommandsResult;
  dependencies: string[];
  detectedFiles: string[];
  mcpMatches: McpServerEntry[];
  unmatchedDependencies: string[];
  registrySuggestions: RegistrySuggestion[];
  registryCandidates: RegistryCandidate[];
  registryWarnings: string[];
}

export type PlanAction = 'create' | 'overwrite' | 'skip' | 'conflict';

export interface GenerationPlan {
  filePath: string;
  exists: boolean;
  action: PlanAction;
  contentHash: string;
  preview: string;
  content: string;
}

export interface CliOptions {
  dryRun: boolean;
  force: boolean;
  enrich: boolean;
  format: OutputFormat;
  verbose: boolean;
  skillLayout: SkillLayout;
  skillBundle: SkillBundle;
  withAgentsMetadata?: boolean;
}

export type AutomationStatus = 'ACTIVE' | 'PAUSED';

export interface AutomationRecord {
  id: string;
  name: string;
  prompt: string;
  status: AutomationStatus;
  rrule: string;
  cwds: string[];
  createdAt: number;
  updatedAt: number;
  nextRunAt?: number;
  lastRunAt?: number;
}

export type ThreadSignalSource = 'automation_runs' | 'inbox_items' | 'archived_sessions' | 'app_server';

export interface ThreadSignal {
  source: ThreadSignalSource;
  threadId?: string;
  title?: string;
  summary?: string;
  cwd?: string;
  createdAt: number;
  updatedAt: number;
  archivedUserMessage?: string;
  archivedAssistantMessage?: string;
}

export type AutomationSuggestionAction = 'create' | 'update';

export interface AutomationSuggestion {
  action: AutomationSuggestionAction;
  automationId?: string;
  name: string;
  prompt: string;
  rrule: string;
  cwds: string[];
  confidence: number;
  evidence: {
    threadCount: number;
    latestUpdatedAt: number;
    sources: ThreadSignalSource[];
  };
  reasonCodes: string[];
}

export interface AutomationAppliedChange {
  action: AutomationSuggestionAction;
  automationId: string;
  filePath: string;
}

export interface AutomationSkippedChange {
  action: AutomationSuggestionAction;
  automationId?: string;
  name: string;
  reason: string;
}

export interface AutomationSuggestResult {
  partial: boolean;
  warnings: string[];
  suggestions: AutomationSuggestion[];
  applied: AutomationAppliedChange[];
  skipped: AutomationSkippedChange[];
  dataSource?: AutomationDataSource;
  fallbackUsed?: boolean;
  sourceBreakdown?: AutomationSourceBreakdown;
}

export type AutomationDataSource = 'local' | 'app-server' | 'hybrid';

export interface AutomationSourceBreakdown {
  automations: 'local' | 'app-server' | 'none';
  threads: 'local' | 'app-server' | 'none';
}

export interface AutomationDataLoadResult {
  automations: AutomationRecord[];
  threadSignals: ThreadSignal[];
  warnings: string[];
  sourceBreakdown: AutomationSourceBreakdown;
  fallbackUsed: boolean;
}

export interface AutomationDataProvider {
  loadAutomations(): Promise<Pick<AutomationDataLoadResult, 'automations' | 'warnings'>>;
  loadThreadSignals(): Promise<Pick<AutomationDataLoadResult, 'threadSignals' | 'warnings'>>;
  healthCheck(): Promise<{ ok: boolean; latencyMs: number; warnings: string[] }>;
}

export interface AutomationsCliOptions {
  format: OutputFormat;
  verbose: boolean;
  force: boolean;
  apply: boolean;
  maxSuggestions: number;
  minConfidence?: number;
  includeBodyFallback: boolean;
  threadsLimit: number;
  dataSource: AutomationDataSource;
  appServerTimeoutMs?: number;
}

export type ChangeCategory = 'agents' | 'skills' | 'mcp-repo' | 'mcp-codex' | 'automation';
export type ChangeRisk = 'low' | 'medium' | 'high';

export interface ChangeSet extends GenerationPlan {
  category: ChangeCategory;
  risk: ChangeRisk;
  reason: string;
}

export interface AutopilotCliOptions {
  format: OutputFormat;
  verbose: boolean;
  enrich: boolean;
  force: boolean;
  mode: AutopilotMode;
  threadScope: ThreadScope;
  mcpTarget: McpTarget;
  preflightOnly: boolean;
  exec?: string;
  rollbackOnFailure: boolean;
  maxSuggestions: number;
  minConfidence?: number;
  includeBodyFallback: boolean;
  threadsLimit: number;
  appServerTimeoutMs?: number;
  skillLayout: SkillLayout;
  skillBundle: SkillBundle;
  withAgentsMetadata?: boolean;
}

export interface AutopilotRunResult {
  schemaVersion: 'autopilot.v1';
  summary: string;
  partial: boolean;
  warnings: string[];
  detected: {
    changes: ChangeSet[];
    suggestions: string[];
  };
  proposed: {
    mode: AutopilotMode;
    appliedByPolicy: ChangeSet[];
    skippedByPolicy: Array<{ filePath: string; category: ChangeCategory; reason: string }>;
  };
  applied: Array<{ filePath: string; action: PlanAction; category: ChangeCategory }>;
  skipped: Array<{ filePath: string; action: PlanAction; category: ChangeCategory; reason: string }>;
  rollback: {
    attempted: boolean;
    applied: boolean;
    restoredPaths: string[];
    warnings: string[];
  };
  exec?: {
    command: string;
    code: number;
  };
}

export interface RunResult {
  plans: GenerationPlan[];
  warnings: string[];
  suggestions: string[];
  partial: boolean;
  registryAutoAdded?: string[];
  registryCandidates?: RegistryCandidate[];
  registryWarnings?: string[];
}
