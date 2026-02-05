import type { AnalysisResult } from '../types/models.js';

export interface EnrichmentOutput {
  projectOverview?: string;
  codeStyleBullets?: string[];
  architectureBullets?: string[];
  conventionsSkillBody?: string;
  provenance: string;
}

export async function maybeEnrich(
  enabled: boolean,
  analysis: AnalysisResult,
): Promise<EnrichmentOutput | null> {
  if (!enabled) {
    return null;
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return null;
  }

  try {
    const openaiMod = (await import('openai')).default;
    const client = new openaiMod({ apiKey, timeout: 15_000, maxRetries: 2 });
    const model = process.env.OPENAI_ENRICH_MODEL || 'gpt-5.1';

    const prompt = {
      project: analysis.repo.projectName,
      monorepo: analysis.repo.monorepo,
      packageManager: analysis.repo.packageManager,
      techs: analysis.techs.map((t) => (t.version ? `${t.name}@${t.version}` : t.name)),
      frameworks: analysis.frameworks.map((f) => f.name),
      commands: analysis.commands.rawScripts,
      mcpMatches: analysis.mcpMatches.map((m) => m.name),
      languages: analysis.languages,
    };

    const response = await client.responses.create({
      model,
      reasoning: { effort: 'low' },
      text: {
        format: {
          type: 'json_schema',
          name: 'agentconfig_enrichment',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              projectOverview: { type: 'string' },
              codeStyleBullets: { type: 'array', items: { type: 'string' } },
              architectureBullets: { type: 'array', items: { type: 'string' } },
              conventionsSkillBody: { type: 'string' },
            },
            required: ['projectOverview', 'codeStyleBullets', 'architectureBullets', 'conventionsSkillBody'],
          },
        },
        verbosity: 'low',
      },
      max_output_tokens: 900,
      input: [
        {
          role: 'system',
          content:
            'You are enriching generated engineering docs. Keep output concise, concrete, and deterministic for the provided repo facts.',
        },
        {
          role: 'user',
          content: `Generate enrichment JSON from this repo analysis: ${JSON.stringify(prompt)}`,
        },
      ],
    });

    const text = response.output_text;
    if (!text) {
      return null;
    }

    const parsed = JSON.parse(text) as Omit<EnrichmentOutput, 'provenance'>;
    return {
      ...parsed,
      provenance: `Enriched with OpenAI ${model} via Responses API (--enrich)`,
    };
  } catch {
    return null;
  }
}
