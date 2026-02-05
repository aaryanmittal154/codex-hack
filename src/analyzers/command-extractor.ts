import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { CommandsResult, FrameworkHint } from '../types/models.js';
import { fileExists } from '../utils/fs.js';

function fromScript(name: string, scripts: Record<string, string>): string | undefined {
  return scripts[name];
}

function detectSingleTestCommand(testCommand: string): string {
  if (testCommand.includes('vitest')) {
    return 'pnpm test --run src/path/to/file.test.ts';
  }
  if (testCommand.includes('jest')) {
    return 'pnpm test src/path/to/file.test.ts';
  }
  if (testCommand.includes('pytest')) {
    return 'pytest path/to/test_file.py::test_case';
  }
  return `${testCommand} <path-to-test>`;
}

async function parseMakeTargets(root: string): Promise<string[]> {
  const makefile = path.join(root, 'Makefile');
  if (!(await fileExists(makefile))) {
    return [];
  }
  const raw = await readFile(makefile, 'utf8');
  const matches = raw.match(/^([a-zA-Z_][\w-]*)\s*:/gm) ?? [];
  return [...new Set(matches.map((target) => target.replace(':', '')))];
}

function parseJustTargets(root: string): string[] {
  const res = spawnSync('just', ['--list', '--unsorted'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
  });
  if (res.status !== 0 || !res.stdout) {
    return [];
  }

  return res.stdout
    .split('\n')
    .map((line) => line.trim().split(/\s+/)[0])
    .filter((line) => Boolean(line) && !line.startsWith('Available'));
}

function choosePackageRunner(packageManager: string): string {
  if (packageManager === 'npm') return 'npm run';
  if (packageManager === 'yarn') return 'yarn';
  if (packageManager === 'bun') return 'bun run';
  return 'pnpm';
}

export async function extractCommands(params: {
  root: string;
  scripts: Record<string, string>;
  frameworkHints: FrameworkHint[];
  packageManager: string;
}): Promise<CommandsResult> {
  const { root, scripts, frameworkHints, packageManager } = params;
  const makeTargets = await parseMakeTargets(root);
  const justTargets = parseJustTargets(root);
  const runner = choosePackageRunner(packageManager);

  const install = { command: `${packageManager} install`, origin: 'package.json' as const };

  const devScript = fromScript('dev', scripts) ?? frameworkHints.find((f) => f.devCommand)?.devCommand;
  const buildScript = fromScript('build', scripts) ?? frameworkHints.find((f) => f.buildCommand)?.buildCommand;
  const testScript = fromScript('test', scripts) ?? (scripts.vitest ? scripts.vitest : undefined);

  return {
    install,
    dev: devScript
      ? {
          command: scripts.dev ? `${runner} dev` : devScript,
          origin: scripts.dev ? 'package.json' : 'framework-default',
        }
      : undefined,
    test: testScript
      ? {
          command: scripts.test ? `${runner} test` : testScript,
          origin: scripts.test ? 'package.json' : 'framework-default',
        }
      : undefined,
    singleTest: testScript
      ? {
          command: detectSingleTestCommand(testScript),
          origin: scripts.test ? 'package.json' : 'framework-default',
        }
      : undefined,
    lintTypecheck: scripts.check
      ? { command: `${runner} check`, origin: 'package.json' }
      : scripts.lint
        ? { command: `${runner} lint`, origin: 'package.json' }
        : undefined,
    lintFix: scripts['check:fix']
      ? { command: `${runner} check:fix`, origin: 'package.json' }
      : scripts['lint:fix']
        ? { command: `${runner} lint:fix`, origin: 'package.json' }
        : undefined,
    build: buildScript
      ? {
          command: scripts.build ? `${runner} build` : buildScript,
          origin: scripts.build ? 'package.json' : 'framework-default',
        }
      : undefined,
    rawScripts: scripts,
    makeTargets,
    justTargets,
  };
}
