DevTeleport v0.2.5 makes choosing a restore destination easier and consolidates pre-restore setup guidance.

## Added
- Parent-folder picker in ordinary restore and shared-store restore. DevTeleport suggests an unused project folder name, skipping existing files, folders and dangling symbolic links.
- Suggestions do not create folders. Restore still enforces no-overwrite protection and requires a fresh review after destination changes.
- Unified readiness summary for restore blockers, expected environment configuration, detected dependency projects and startup approval.
- Native desktop regression checks for destination collisions, cancellation, no creation and retained review requirements, included in CI and packaged verification.

## Validation
The final versioned Apple Silicon build passed all 24 native stages and 133 source/core/security tests, including packaged destination controls and existing capture/restore/store workflows.

## Scope and limits
This release contains the first roadmap increment. Scheduled checkpoints, safe store cleanup, new desktop database/volume controls, chunk-level deduplication and portable setup recipes are not included. Readiness is a preflight summary, not proof that a restored server can run. Installation and startup retain separate approvals.

The DMG targets Apple Silicon Macs. This is an ad-hoc-signed development prerelease without Developer ID signing or notarization; macOS may block downloaded apps. Automatic update installation remains disabled. npm publication is separate and is not performed by this release.

DMG SHA-256: `4a3f7770c89dbd43a086f6d94aca6ed8d270615bd7cc4c8c01b62b72b2b4fa09`
