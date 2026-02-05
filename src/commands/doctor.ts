import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { analyzeCodebase } from '../analyzers/index.js';
import { fileExists, isDirectory, listFilesRecursive } from '../utils/fs.js';
import { checkRegistryHealth } from '../utils/registry.js';
import { validateSkillContent } from '../utils/skill.js';
import { checkAppServerHealth } from '../utils/codex-app-server.js';
import type { CliOptions } from '../types/models.js';
import { EXIT_CODES } from '../types/exit-codes.js';

function print(format: CliOptions['format'], payload: unknown, text: string): void {
  if (format === 'json') {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  console.log(text);
}

export async function runDoctor(pathArg: string, options: CliOptions): Promise<number> {
  try {
    const root = path.resolve(pathArg);
    if (!(await isDirectory(root))) {
      print(options.format, { ok: false, reason: 'path is not a directory', root }, `Invalid directory: ${root}`);
      return EXIT_CODES.USAGE_ERROR;
    }

    const analysis = await analyzeCodebase(root, { verbose: options.verbose });
    const registry = await checkRegistryHealth();
    const appServer = await checkAppServerHealth({ timeoutMs: 2000 });

    const skillTargets =
      options.skillLayout === 'dual'
        ? [path.join(root, '.codex', 'skills'), path.join(root, '.agents', 'skills')]
        : [
            path.join(
              root,
              options.skillLayout === 'claude' ? '.claude' : options.skillLayout === 'agents' ? '.agents' : '.codex',
              'skills',
            ),
          ];

    const targets = [
      path.join(root, '.mcp.json'),
      path.join(root, 'AGENTS.md'),
      ...skillTargets,
    ];
    const targetStatus = await Promise.all(
      targets.map(async (target) => ({
        target,
        exists: await fileExists(target),
      })),
    );

    const skillValidationWarnings: string[] = [];
    for (const skillTarget of skillTargets) {
      if (!(await fileExists(skillTarget))) {
        continue;
      }
      const files = await listFilesRecursive(skillTarget);
      for (const filePath of files) {
        if (!filePath.endsWith('SKILL.md')) {
          continue;
        }
        const content = await readFile(filePath, 'utf8');
        for (const warning of validateSkillContent(content)) {
          skillValidationWarnings.push(`${filePath}: ${warning}`);
        }
      }
    }

    const justAvailable = analysis.commands.justTargets.length > 0;
    const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY);

    const payload = {
      ok: true,
      root,
      packageManager: analysis.repo.packageManager,
      monorepo: analysis.repo.monorepo,
      techs: analysis.techs.map((t) => t.name),
      justAvailable,
      registry,
      hasOpenAiKey,
      appServer,
      targets: targetStatus,
      skillTargets,
      skillValidationWarnings,
    };

    const text = [
      `Doctor report for ${root}`,
      `- Package manager: ${analysis.repo.packageManager}`,
      `- Monorepo: ${analysis.repo.monorepo ? 'yes' : 'no'}`,
      `- just available: ${justAvailable ? 'yes' : 'no'}`,
      `- Registry: ${registry.message}`,
      `- OPENAI_API_KEY: ${hasOpenAiKey ? 'present' : 'missing'}`,
      `- App-server: ${appServer.ok ? 'reachable' : 'unavailable'} (${appServer.latencyMs}ms)`,
      `- Skill targets: ${skillTargets.join(', ')}`,
      `- Skill validation warnings: ${skillValidationWarnings.length}`,
    ].join('\n');

    print(options.format, payload, text);
    return EXIT_CODES.SUCCESS;
  } catch (error) {
    console.error((error as Error).message);
    return EXIT_CODES.RUNTIME_ERROR;
  }
}
