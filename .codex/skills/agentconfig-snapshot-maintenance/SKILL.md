---
name: agentconfig-snapshot-maintenance
description: Maintain fixture and snapshot consistency for generators and integration tests after analyzer, command, or writer changes.
---
# Agentconfig Snapshot Maintenance

Use this skill when generated outputs or fixtures change.

## Workflow
- Run full test suite and identify snapshot deltas.
- Verify each snapshot change corresponds to intended behavior.
- Keep fixture inputs minimal and deterministic.
- Avoid introducing unstable absolute paths or nondeterministic ordering.

## References
- See references/snapshot-workflow.md for a safe update checklist.
