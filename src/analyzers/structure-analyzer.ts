import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileExists, listFilesRecursive } from '../utils/fs.js';
import type { LanguageBreakdown } from '../types/models.js';

function extToLanguage(ext: string): string {
  const map: Record<string, string> = {
    '.ts': 'TypeScript',
    '.tsx': 'TypeScript',
    '.js': 'JavaScript',
    '.jsx': 'JavaScript',
    '.py': 'Python',
    '.rs': 'Rust',
    '.go': 'Go',
    '.java': 'Java',
    '.css': 'CSS',
    '.md': 'Markdown',
    '.json': 'JSON',
  };
  return map[ext] ?? 'Other';
}

export async function detectPackageManager(root: string): Promise<string> {
  const checks: Array<[string, string]> = [
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lockb', 'bun'],
    ['bun.lock', 'bun'],
    ['package-lock.json', 'npm'],
  ];
  for (const [lockfile, manager] of checks) {
    if (await fileExists(path.join(root, lockfile))) {
      return manager;
    }
  }
  return 'pnpm';
}

export async function detectMonorepo(root: string): Promise<boolean> {
  const markers = ['pnpm-workspace.yaml', 'lerna.json', 'nx.json', 'turbo.json', 'rush.json'];
  for (const marker of markers) {
    if (await fileExists(path.join(root, marker))) {
      return true;
    }
  }

  const packageJsonPath = path.join(root, 'package.json');
  if (!(await fileExists(packageJsonPath))) {
    return false;
  }

  try {
    const pkg = JSON.parse(await readFile(packageJsonPath, 'utf8')) as { workspaces?: unknown };
    if (pkg.workspaces) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

export async function detectLanguages(root: string): Promise<LanguageBreakdown> {
  try {
    const mod = (await import('linguist-js')) as unknown as {
      default?: (
        path?: string,
        opts?: unknown,
      ) => Promise<
        | Record<string, number>
        | {
            languages?: {
              bytes?: number;
              results?: Record<string, { bytes?: number }>;
            };
          }
      >;
    };
    if (typeof mod.default === 'function') {
      const result = await mod.default(root);
      if (result && typeof result === 'object' && 'languages' in result) {
        const payload = result as {
          languages?: { bytes?: number; results?: Record<string, { bytes?: number }> };
        };
        const totalBytes = payload.languages?.bytes ?? 0;
        const languageResults = payload.languages?.results ?? {};
        if (totalBytes > 0) {
          const normalized: LanguageBreakdown = {};
          for (const [language, info] of Object.entries(languageResults)) {
            const bytes = info.bytes ?? 0;
            normalized[language] = Number((bytes / totalBytes).toFixed(4));
          }
          return normalized;
        }
      } else {
        return (result as Record<string, number>) ?? {};
      }
    }
  } catch {
    // fallback below
  }

  const files = await listFilesRecursive(root);
  const counts: Record<string, number> = {};

  for (const file of files) {
    const language = extToLanguage(path.extname(file));
    counts[language] = (counts[language] ?? 0) + 1;
  }

  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  if (!total) {
    return {};
  }

  const normalized: LanguageBreakdown = {};
  for (const [language, count] of Object.entries(counts)) {
    normalized[language] = Number((count / total).toFixed(4));
  }
  return normalized;
}
