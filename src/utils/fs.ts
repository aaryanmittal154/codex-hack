import { createHash } from 'node:crypto';
import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { constants } from 'node:fs';
import { stdin as input, stdout as output } from 'node:process';
import readline from 'node:readline/promises';
import type { GenerationPlan } from '../types/models.js';

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function readTextIfExists(filePath: string): Promise<string | null> {
  if (!(await fileExists(filePath))) {
    return null;
  }
  return readFile(filePath, 'utf8');
}

export function stableHash(content: string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 12);
}

export function preview(content: string, lines = 12): string {
  return content.split('\n').slice(0, lines).join('\n');
}

export async function ensureDir(filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
}

export function toPlan(filePath: string, exists: boolean, content: string): GenerationPlan {
  return {
    filePath,
    exists,
    action: exists ? 'conflict' : 'create',
    contentHash: stableHash(content),
    preview: preview(content),
    content,
  };
}

export async function listFilesRecursive(root: string): Promise<string[]> {
  const entries: string[] = [];
  async function walk(current: string): Promise<void> {
    const dirents = await readdir(current, { withFileTypes: true });
    for (const dirent of dirents) {
      if (
        dirent.name === 'node_modules' ||
        dirent.name === '.git' ||
        dirent.name === 'dist' ||
        dirent.name === '.agentconfig'
      ) {
        continue;
      }
      const absolute = path.join(current, dirent.name);
      if (dirent.isDirectory()) {
        await walk(absolute);
      } else {
        entries.push(absolute);
      }
    }
  }
  await walk(root);
  return entries;
}

export async function isDirectory(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isDirectory();
  } catch {
    return false;
  }
}

export async function confirmOverwrite(filePath: string): Promise<boolean> {
  const rl = readline.createInterface({ input, output });
  try {
    const answer = await rl.question(`Overwrite existing file ${filePath}? [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

export async function confirmYesNo(question: string): Promise<boolean> {
  const rl = readline.createInterface({ input, output });
  try {
    const answer = await rl.question(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

export async function applyPlans(
  plans: GenerationPlan[],
  options: { dryRun: boolean; force: boolean; isInteractive: boolean },
): Promise<{ applied: GenerationPlan[]; skipped: GenerationPlan[]; conflict: boolean }> {
  const applied: GenerationPlan[] = [];
  const skipped: GenerationPlan[] = [];
  let conflict = false;

  for (const plan of plans) {
    const next = { ...plan };
    if (!next.exists) {
      next.action = 'create';
      if (!options.dryRun) {
        await ensureDir(next.filePath);
        await writeFile(next.filePath, next.content, 'utf8');
      }
      applied.push(next);
      continue;
    }

    if (options.force) {
      next.action = 'overwrite';
      if (!options.dryRun) {
        await ensureDir(next.filePath);
        await writeFile(next.filePath, next.content, 'utf8');
      }
      applied.push(next);
      continue;
    }

    if (!options.isInteractive) {
      next.action = 'conflict';
      conflict = true;
      skipped.push(next);
      continue;
    }

    const approved = await confirmOverwrite(next.filePath);
    if (!approved) {
      next.action = 'skip';
      skipped.push(next);
      continue;
    }

    next.action = 'overwrite';
    if (!options.dryRun) {
      await ensureDir(next.filePath);
      await writeFile(next.filePath, next.content, 'utf8');
    }
    applied.push(next);
  }

  return { applied, skipped, conflict };
}
