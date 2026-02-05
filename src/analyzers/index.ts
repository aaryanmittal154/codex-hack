import path from 'node:path';
import { detectTechStack } from './stack-detector.js';
import { parseManifests } from './manifest-parser.js';
import { detectFrameworks } from './framework-detector.js';
import { extractCommands } from './command-extractor.js';
import { detectLanguages, detectMonorepo, detectPackageManager } from './structure-analyzer.js';
import { detectMcpServersFromCodebase } from '../mappings/dep-to-mcp.js';
import { fetchRegistryCandidates } from '../utils/registry.js';
import type { AnalysisResult } from '../types/models.js';
import { listFilesRecursive } from '../utils/fs.js';

export async function analyzeCodebase(root: string, options?: { verbose?: boolean }): Promise<AnalysisResult> {
  const projectRoot = path.resolve(root);
  const [manifest, techs, monorepo, packageManager, languages, detectedFiles] = await Promise.all([
    parseManifests(projectRoot),
    detectTechStack(projectRoot),
    detectMonorepo(projectRoot),
    detectPackageManager(projectRoot),
    detectLanguages(projectRoot),
    listFilesRecursive(projectRoot),
  ]);

  const dependencies = [...new Set([...manifest.dependencies, ...manifest.devDependencies])].sort((a, b) =>
    a.localeCompare(b),
  );
  const frameworks = await detectFrameworks(dependencies);
  const commands = await extractCommands({
    root: projectRoot,
    scripts: manifest.scripts,
    frameworkHints: frameworks,
    packageManager,
  });

  const mcpDetection = detectMcpServersFromCodebase({ dependencies, files: detectedFiles, root: projectRoot });
  const registry = await fetchRegistryCandidates(mcpDetection.unmatchedDependencies, {
    root: projectRoot,
    verbose: options?.verbose ?? false,
  });

  return {
    repo: {
      root: projectRoot,
      projectName: path.basename(projectRoot),
      monorepo,
      packageManager,
    },
    techs,
    languages,
    frameworks,
    commands,
    dependencies,
    detectedFiles,
    mcpMatches: mcpDetection.matched,
    unmatchedDependencies: mcpDetection.unmatchedDependencies,
    registrySuggestions: registry.suggestions,
    registryCandidates: registry.candidates,
    registryWarnings: registry.warnings,
  };
}
