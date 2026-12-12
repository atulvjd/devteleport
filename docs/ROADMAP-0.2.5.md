# v0.2.5 incremental work — 8 December 2026

User requested all seven roadmap items, implemented incrementally. The first increment is prepared in v0.2.5; see RELEASE-0.2.5.md for final packaged verification. The installed app is unchanged.

## First increment implemented

- Parent-folder selection and unused restore-name suggestion in ordinary restore and store restore. Existing files and dangling symbolic links count as occupied; no folder is created during suggestion. The normal no-overwrite restore check remains authoritative. Changing a suggested destination invalidates prior review.
- Unified pre-restore readiness summary for blockers, configuration names, detected dependency projects and startup approval. This is a preflight summary, not proof that a server can run; actual installation and startup retain separate approvals.
- Fresh source verification: 133 tests, zero failures/skips; strict checks; 32 dark/light layouts; existing real desktop store workflow; dedicated normal-entry destination-button acceptance with collisions/cancellation/no creation/review guards. No fresh packaged DMG or full native gate is claimed for this increment.

## Remaining increments

1. Safe checkpoint deletion and unreferenced-object cleanup with preview, approval, stale-plan validation and concurrent-writer protection.
2. Scheduled checkpoints with explicit project/secret/storage rules.
3. Desktop store database/volume restore mappings and approvals.
4. Chunk-based deduplication with compatibility and corruption/recovery coverage.
5. Portable reviewed setup recipe, revalidated on the destination.
6. Expand the readiness summary into a post-install running-state checklist, using actual results rather than assuming installation success.

Evidence: `dist/roadmap-0.2.5-first/`. Do not describe the remaining work as implemented. User subsequently authorized commits, push and v0.2.5 GitHub DMG publication on 12 December 2026.
