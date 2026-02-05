import { runGeneration } from './run-generation.js';
import type { CliOptions } from '../types/models.js';

export async function runInit(pathArg: string, options: CliOptions): Promise<number> {
  return runGeneration({
    root: pathArg,
    include: ['mcp', 'agents', 'skills'],
    options,
  });
}
