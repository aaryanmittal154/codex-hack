---
name: agentconfig-registry-triage
description: Diagnose MCP registry candidate misses, low-confidence scoring, and registry offline fallback behavior in this repository.
---
# Agentconfig Registry Triage

Use this skill when registry suggestions are missing, noisy, or unexpectedly auto-added.

## Workflow
- Reproduce with `--verbose` and collect registry candidates and warnings.
- Check score thresholds and reasons before changing defaults.
- Preserve non-fatal offline fallback behavior and existing exit-code semantics.
- Add or update tests for any scoring or warning behavior changes.

## References
- See references/registry-debug-checklist.md for a deterministic triage sequence.
