import type { AnalysisResult } from '../types/models.js';

export function toKebabCase(input: string): string {
  const normalized = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return normalized || 'project-skill';
}

export function trimDescription(description: string): string {
  return description.slice(0, 1024);
}

export function enforceBodyBudget(body: string, maxChars = 20_000): string {
  if (body.length <= maxChars) {
    return body;
  }
  return `${body.slice(0, maxChars)}\n\n...\n\nAdditional details moved to references/.`;
}

export interface SkillFrontmatter {
  name: string;
  description: string;
}

const MAX_NAME_LEN = 100;
const MAX_DESCRIPTION_LEN = 500;

export function validateSkillFrontmatter(frontmatter: SkillFrontmatter): string[] {
  const warnings: string[] = [];
  const name = frontmatter.name.trim();
  const description = frontmatter.description.trim();

  if (!name) {
    warnings.push('Skill name is empty.');
  }
  if (name.length > MAX_NAME_LEN) {
    warnings.push(`Skill name exceeds ${MAX_NAME_LEN} characters.`);
  }
  if (/\r|\n/.test(name)) {
    warnings.push('Skill name must be single-line.');
  }

  if (!description) {
    warnings.push('Skill description is empty.');
  }
  if (description.length > MAX_DESCRIPTION_LEN) {
    warnings.push(`Skill description exceeds ${MAX_DESCRIPTION_LEN} characters.`);
  }
  if (/\r|\n/.test(description)) {
    warnings.push('Skill description must be single-line.');
  }

  return warnings;
}

export function parseSkillFrontmatter(skillMd: string): SkillFrontmatter | null {
  const lines = skillMd.split('\n');
  if (lines.length < 3 || lines[0] !== '---') {
    return null;
  }
  let endIdx = -1;
  for (let idx = 1; idx < lines.length; idx += 1) {
    if (lines[idx] === '---') {
      endIdx = idx;
      break;
    }
  }
  if (endIdx === -1) {
    return null;
  }

  let name = '';
  let description = '';
  for (const line of lines.slice(1, endIdx)) {
    if (line.startsWith('name:')) {
      name = line.slice('name:'.length).trim();
    } else if (line.startsWith('description:')) {
      description = line.slice('description:'.length).trim();
    }
  }

  if (!name && !description) {
    return null;
  }
  return { name, description };
}

export function validateSkillContent(skillMd: string): string[] {
  const frontmatter = parseSkillFrontmatter(skillMd);
  if (!frontmatter) {
    return ['Missing or malformed YAML frontmatter with name and description.'];
  }
  return validateSkillFrontmatter(frontmatter);
}

const AGENTCONFIG_CURATED = ['doc', 'openai-docs', 'gh-fix-ci', 'security-best-practices'];

export function recommendedCuratedSkills(analysis: AnalysisResult): string[] {
  if (analysis.repo.projectName === 'agentconfig' || analysis.repo.projectName === 'codex-hack') {
    return [...AGENTCONFIG_CURATED];
  }
  return [];
}

export function renderCuratedSkillSuggestionLines(analysis: AnalysisResult): string[] {
  return recommendedCuratedSkills(analysis).map(
    (skillName) =>
      `Consider installing curated skill "${skillName}" via $skill-installer (non-auto-install recommendation).`,
  );
}

export function renderCuratedSkillSuggestionLinesFromSkills(skillNames: string[]): string[] {
  return skillNames.map(
    (skillName) =>
      `Consider installing curated skill "${skillName}" via $skill-installer (non-auto-install recommendation).`,
  );
}
