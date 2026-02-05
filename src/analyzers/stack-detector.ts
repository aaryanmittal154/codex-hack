import type { TechInfo } from '../types/models.js';

export async function detectTechStack(root: string): Promise<TechInfo[]> {
  try {
    const mod = await import('@specfy/stack-analyser');
    const analyseRepo = (mod as { analyseRepo?: (path: string) => Promise<unknown> }).analyseRepo;
    if (!analyseRepo) {
      return [];
    }
    const result = (await analyseRepo(root)) as { techs?: Array<{ name: string; version?: string; type?: string }> };
    return (result.techs ?? []).map((tech) => ({
      name: tech.name,
      version: tech.version,
      type: tech.type,
    }));
  } catch {
    return [];
  }
}
