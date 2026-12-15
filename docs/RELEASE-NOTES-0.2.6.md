DevTeleport v0.2.6 improves restore reliability and readiness reporting.

## Fixed
- Late progress messages no longer overwrite completed desktop operation status with “Running.” A native regression injects a delayed progress event after inspection.
- Store restore now displays the full readiness checklist used by ordinary restore, including environment configuration, dependencies, startup guidance and storage checks.
- Suggested destination names respect UTF-8 filesystem byte limits without splitting Unicode characters.

## Validation
Final release validation passed all 24 native stages and 134 source/core/security tests, including packaged retry/restart/cancellation, store readiness, destination controls, PostgreSQL/Docker, transfer, CLI/editor hosts, visual themes and actual DMG integrity.

## Download and limitations
Apple Silicon (M-series) Macs only. Development prerelease with an ad-hoc signature, without Developer ID signing or notarization; macOS may block downloaded applications. Automatic update installation remains disabled.

This is a reliability release. Scheduling, safe checkpoint cleanup, chunk deduplication, expanded desktop component mappings and portable setup recipes remain unfinished roadmap items. npm publication is separate and is not performed here.

DMG SHA-256: `2cadb4a76ea1adfe8d221f5d784ce3d1bc5aac7ec39720da6f8d045a112b786e`
