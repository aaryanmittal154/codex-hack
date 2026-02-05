import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileExists } from '../utils/fs.js';

export interface ManifestData {
  dependencies: string[];
  devDependencies: string[];
  scripts: Record<string, string>;
  packageJson?: Record<string, unknown>;
}

export async function parseManifests(root: string): Promise<ManifestData> {
  const packageJsonPath = path.join(root, 'package.json');
  if (!(await fileExists(packageJsonPath))) {
    return { dependencies: [], devDependencies: [], scripts: {} };
  }

  const raw = await readFile(packageJsonPath, 'utf8');
  const parsed = JSON.parse(raw) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
  };

  return {
    dependencies: Object.keys(parsed.dependencies ?? {}),
    devDependencies: Object.keys(parsed.devDependencies ?? {}),
    scripts: parsed.scripts ?? {},
    packageJson: parsed as Record<string, unknown>,
  };
}
