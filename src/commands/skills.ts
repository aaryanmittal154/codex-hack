import { runGeneration } from './run-generation.js';
import type { CliOptions } from '../types/models.js';

export async function runSkills(pathArg: string, options: CliOptions): Promise<number> {
  return runGeneration({
    root: pathArg,
    include: ['skills'],
    options,
  });
}
