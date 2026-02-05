#!/usr/bin/env node
import { Command } from 'commander';
import { runInit } from './commands/init.js';
import { runMcp } from './commands/mcp.js';
import { runAgents } from './commands/agents.js';
import { runSkills } from './commands/skills.js';
import { runDoctor } from './commands/doctor.js';
import { runAutomations } from './commands/automations.js';
import { runAutopilot } from './commands/autopilot.js';
import type {
  AutopilotCliOptions,
  AutomationsCliOptions,
  AutopilotMode,
  CliOptions,
  McpTarget,
  OutputFormat,
  SkillBundle,
  SkillLayout,
  ThreadScope,
} from './types/models.js';

interface RawOptions {
  dryRun?: boolean;
  force?: boolean;
  enrich?: boolean;
  format?: OutputFormat;
  verbose?: boolean;
  skillLayout?: SkillLayout;
  skillBundle?: SkillBundle;
  withAgentsMetadata?: boolean;
  withoutAgentsMetadata?: boolean;
  apply?: boolean;
  maxSuggestions?: string;
  minConfidence?: string;
  includeBodyFallback?: boolean;
  noIncludeBodyFallback?: boolean;
  threadsLimit?: string;
  dataSource?: string;
  appServerTimeoutMs?: string;
  mode?: string;
  threadScope?: string;
  mcpTarget?: string;
  preflightOnly?: boolean;
  exec?: string;
  rollbackOnFailure?: boolean;
}

function normalizeOptions(raw: RawOptions): CliOptions {
  const withAgentsMetadata =
    raw.withAgentsMetadata === true ? true : raw.withoutAgentsMetadata === true ? false : undefined;

  return {
    dryRun: Boolean(raw.dryRun),
    force: Boolean(raw.force),
    enrich: Boolean(raw.enrich),
    format: raw.format === 'json' ? 'json' : 'text',
    verbose: Boolean(raw.verbose),
    skillLayout:
      raw.skillLayout === 'agents' || raw.skillLayout === 'claude' || raw.skillLayout === 'dual'
        ? raw.skillLayout
        : 'codex',
    skillBundle:
      raw.skillBundle === 'minimal' || raw.skillBundle === 'full' ? raw.skillBundle : 'recommended',
    withAgentsMetadata,
  };
}

function toOptionalNumber(input: string | undefined): number | undefined {
  if (input === undefined) {
    return undefined;
  }
  const parsed = Number(input);
  if (!Number.isFinite(parsed)) {
    return undefined;
  }
  return parsed;
}

function normalizeAutomationsOptions(raw: RawOptions): AutomationsCliOptions {
  const includeBodyFallback =
    raw.includeBodyFallback === true ? true : raw.noIncludeBodyFallback === true ? false : true;
  const maxSuggestionsRaw = toOptionalNumber(raw.maxSuggestions);
  const threadsLimitRaw = toOptionalNumber(raw.threadsLimit);
  return {
    format: raw.format === 'json' ? 'json' : 'text',
    verbose: Boolean(raw.verbose),
    force: Boolean(raw.force),
    apply: Boolean(raw.apply),
    maxSuggestions:
      typeof maxSuggestionsRaw === 'number' && maxSuggestionsRaw > 0
        ? Math.floor(maxSuggestionsRaw)
        : 10,
    minConfidence: toOptionalNumber(raw.minConfidence),
    includeBodyFallback,
    threadsLimit:
      typeof threadsLimitRaw === 'number' && threadsLimitRaw > 0 ? Math.floor(threadsLimitRaw) : 200,
    dataSource:
      raw.dataSource === 'local' || raw.dataSource === 'app-server' || raw.dataSource === 'hybrid'
        ? raw.dataSource
        : 'hybrid',
    appServerTimeoutMs: toOptionalNumber(raw.appServerTimeoutMs),
  };
}

function normalizeAutopilotOptions(raw: RawOptions): AutopilotCliOptions {
  const includeBodyFallback =
    raw.includeBodyFallback === true ? true : raw.noIncludeBodyFallback === true ? false : true;
  const maxSuggestionsRaw = toOptionalNumber(raw.maxSuggestions);
  const threadsLimitRaw = toOptionalNumber(raw.threadsLimit);
  const mode: AutopilotMode =
    raw.mode === 'assist' || raw.mode === 'guarded' || raw.mode === 'full' ? raw.mode : 'full';
  const threadScope: ThreadScope =
    raw.threadScope === 'all' || raw.threadScope === 'team' || raw.threadScope === 'workspace'
      ? raw.threadScope
      : 'workspace';
  const mcpTarget: McpTarget =
    raw.mcpTarget === 'repo' || raw.mcpTarget === 'codex' || raw.mcpTarget === 'both'
      ? raw.mcpTarget
      : 'both';
  const withAgentsMetadata =
    raw.withAgentsMetadata === true ? true : raw.withoutAgentsMetadata === true ? false : undefined;

  return {
    format: raw.format === 'json' ? 'json' : 'text',
    verbose: Boolean(raw.verbose),
    enrich: raw.enrich !== false,
    force: Boolean(raw.force),
    mode,
    threadScope,
    mcpTarget,
    preflightOnly: Boolean(raw.preflightOnly),
    exec: raw.exec,
    rollbackOnFailure: Boolean(raw.rollbackOnFailure),
    maxSuggestions:
      typeof maxSuggestionsRaw === 'number' && maxSuggestionsRaw > 0
        ? Math.floor(maxSuggestionsRaw)
        : 10,
    minConfidence: toOptionalNumber(raw.minConfidence),
    includeBodyFallback,
    threadsLimit:
      typeof threadsLimitRaw === 'number' && threadsLimitRaw > 0 ? Math.floor(threadsLimitRaw) : 200,
    appServerTimeoutMs: toOptionalNumber(raw.appServerTimeoutMs),
    skillLayout:
      raw.skillLayout === 'agents' || raw.skillLayout === 'claude' || raw.skillLayout === 'dual'
        ? raw.skillLayout
        : 'codex',
    skillBundle:
      raw.skillBundle === 'minimal' || raw.skillBundle === 'full' ? raw.skillBundle : 'recommended',
    withAgentsMetadata,
  };
}

function registerCommonOptions(command: Command): Command {
  return command
    .option('--dry-run', 'Print plans but do not write files')
    .option('--force', 'Overwrite existing files')
    .option('--enrich', 'Enable OpenAI enrichment')
    .option('--format <format>', 'Output format: text or json', 'text')
    .option('--verbose', 'Print additional detection details')
    .option('--skill-layout <layout>', 'Skill output layout: codex, agents, claude, or dual', 'codex')
    .option('--skill-bundle <bundle>', 'Skill bundle size: minimal, recommended, or full', 'recommended')
    .option('--with-agents-metadata', 'Generate agents/openai.yaml metadata for generated skills')
    .option('--without-agents-metadata', 'Disable generating agents/openai.yaml metadata for generated skills');
}

async function runWithExit(fn: () => Promise<number>): Promise<void> {
  const code = await fn();
  process.exitCode = code;
}

const program = new Command();
program
  .name('agentconfig')
  .version('0.1.0')
  .description('Auto-generate AI agent configs from codebase analysis');

registerCommonOptions(program.command('init').argument('[path]', 'Project root', '.')).action(
  async (pathArg: string, rawOptions: RawOptions) =>
    runWithExit(() => runInit(pathArg, normalizeOptions(rawOptions))),
);

registerCommonOptions(program.command('mcp').argument('[path]', 'Project root', '.')).action(
  async (pathArg: string, rawOptions: RawOptions) =>
    runWithExit(() => runMcp(pathArg, normalizeOptions(rawOptions))),
);

registerCommonOptions(program.command('agents').argument('[path]', 'Project root', '.')).action(
  async (pathArg: string, rawOptions: RawOptions) =>
    runWithExit(() => runAgents(pathArg, normalizeOptions(rawOptions))),
);

registerCommonOptions(program.command('skills').argument('[path]', 'Project root', '.')).action(
  async (pathArg: string, rawOptions: RawOptions) =>
    runWithExit(() => runSkills(pathArg, normalizeOptions(rawOptions))),
);

registerCommonOptions(program.command('doctor').argument('[path]', 'Project root', '.')).action(
  async (pathArg: string, rawOptions: RawOptions) =>
    runWithExit(() => runDoctor(pathArg, normalizeOptions(rawOptions))),
);

program
  .command('automations')
  .argument('[path]', 'Project root', '.')
  .option('--format <format>', 'Output format: text or json', 'text')
  .option('--verbose', 'Print additional details')
  .option('--force', 'Overwrite existing automation files when applying')
  .option('--apply', 'Apply eligible local automation suggestions')
  .option('--max-suggestions <n>', 'Maximum number of suggestions to output', '10')
  .option('--min-confidence <n>', 'Minimum confidence threshold (0..1) for apply')
  .option('--include-body-fallback', 'Use archived message snippets when metadata confidence is low')
  .option('--no-include-body-fallback', 'Disable fallback parsing of archived message snippets')
  .option('--threads-limit <n>', 'Maximum local thread artifacts to process', '200')
  .option('--data-source <source>', 'Automation data source: local, app-server, or hybrid', 'hybrid')
  .option('--app-server-timeout-ms <n>', 'Timeout for app-server calls in milliseconds', '5000')
  .action(async (pathArg: string, rawOptions: RawOptions) =>
    runWithExit(() => runAutomations(pathArg, normalizeAutomationsOptions(rawOptions))),
  );

program
  .command('autopilot')
  .argument('[path]', 'Project root', '.')
  .option('--format <format>', 'Output format: text or json', 'text')
  .option('--verbose', 'Print additional details')
  .option('--enrich', 'Enable OpenAI enrichment', true)
  .option('--no-enrich', 'Disable OpenAI enrichment')
  .option('--force', 'Overwrite existing files when applying')
  .option('--mode <mode>', 'Autopilot mode: full, guarded, assist', 'full')
  .option('--thread-scope <scope>', 'Thread scope: workspace, all, team', 'workspace')
  .option('--mcp-target <target>', 'MCP target: repo, codex, both', 'both')
  .option('--preflight-only', 'Compute and report changes without applying writes')
  .option('--exec <command>', 'Run command after autopilot preflight/apply succeeds')
  .option('--rollback-on-failure', 'Rollback applied writes if exec command fails')
  .option('--max-suggestions <n>', 'Maximum number of automation suggestions to evaluate', '10')
  .option('--min-confidence <n>', 'Minimum automation confidence threshold (0..1)')
  .option('--include-body-fallback', 'Use archived message snippets when metadata confidence is low')
  .option('--no-include-body-fallback', 'Disable fallback parsing of archived message snippets')
  .option('--threads-limit <n>', 'Maximum thread artifacts to process', '200')
  .option('--app-server-timeout-ms <n>', 'Timeout for app-server calls in milliseconds', '5000')
  .option('--skill-layout <layout>', 'Skill output layout: codex, agents, claude, or dual', 'codex')
  .option('--skill-bundle <bundle>', 'Skill bundle size: minimal, recommended, or full', 'recommended')
  .option('--with-agents-metadata', 'Generate agents/openai.yaml metadata for generated skills')
  .option('--without-agents-metadata', 'Disable generating agents/openai.yaml metadata for generated skills')
  .action(async (pathArg: string, rawOptions: RawOptions) =>
    runWithExit(() => runAutopilot(pathArg, normalizeAutopilotOptions(rawOptions))),
  );

void program.parseAsync(process.argv);
