---
name: agentconfig-skill-authoring
description: Create or update generated skills with strict frontmatter constraints, clear trigger descriptions, and deterministic references for Codex-compatible skill execution.
---
# Agentconfig Skill Authoring

Use this skill when modifying generated SKILL.md files or skill metadata.

## Rules
- Keep frontmatter `name` single-line and <= 100 characters.
- Keep frontmatter `description` single-line and <= 500 characters.
- Make `description` explicit about when to trigger the skill.
- Keep SKILL body concise and move detailed guidance to references/.

## References
- See references/skill-spec.md for local generation constraints.
