import { runGeneration } from './run-generation.js';
import type { CliOptions } from '../types/models.js';

export async function runAgents(pathArg: string, options: CliOptions): Promise<number> {
  return runGeneration({
    root: pathArg,
    include: ['agents'],
    options,
  });
}
