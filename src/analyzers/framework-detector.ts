import type { FrameworkHint } from '../types/models.js';

const FRAMEWORK_COMMANDS: Record<string, { dev?: string; build?: string; outputDirectory?: string }> = {
  next: { dev: 'next dev', build: 'next build', outputDirectory: '.next' },
  nuxt: { dev: 'nuxt dev', build: 'nuxt build', outputDirectory: '.output' },
  vite: { dev: 'vite', build: 'vite build', outputDirectory: 'dist' },
  react: { dev: 'vite', build: 'vite build', outputDirectory: 'dist' },
  sveltekit: { dev: 'svelte-kit dev', build: 'svelte-kit build', outputDirectory: 'build' },
};

export async function detectFrameworks(dependencies: string[]): Promise<FrameworkHint[]> {
  const hints: FrameworkHint[] = [];
  const dedup = new Set<string>();

  for (const dep of dependencies) {
    const known = FRAMEWORK_COMMANDS[dep];
    if (known && !dedup.has(dep)) {
      hints.push({
        name: dep,
        devCommand: known.dev,
        buildCommand: known.build,
        outputDirectory: known.outputDirectory,
      });
      dedup.add(dep);
    }
  }

  try {
    const mod = (await import('@vercel/frameworks')) as unknown as {
      frameworks?: ReadonlyArray<{
        slug?: string;
        name?: string;
        settings?: {
          buildCommand?: { value?: string };
          devCommand?: { value?: string };
          outputDirectory?: { value?: string };
        };
      }>;
    };
    for (const framework of mod.frameworks ?? []) {
      const slug = framework.slug ?? framework.name?.toLowerCase();
      if (!slug || !dependencies.includes(slug) || dedup.has(slug)) {
        continue;
      }
      hints.push({
        name: slug,
        devCommand: framework.settings?.devCommand?.value,
        buildCommand: framework.settings?.buildCommand?.value,
        outputDirectory: framework.settings?.outputDirectory?.value,
      });
      dedup.add(slug);
    }
  } catch {
    // Fallback map above is enough for MVP.
  }

  return hints;
}
