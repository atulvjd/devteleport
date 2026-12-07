DevTeleport v0.2.4 adds encrypted shared checkpoint storage, integrity checking, a clearer desktop interface, and startup log privacy fixes.

## Added
- Shared snapshot store: identical file content is encrypted once and reused across checkpoints, including renamed/copied files.
- CLI commands to initialize, capture, import, list, export and restore store checkpoints.
- Read-only `fsck` checks for missing, corrupted or unauthenticated store/archive content.
- Desktop Snapshot library controls for reviewed checkpoint capture, files-and-Git restore, standalone `.dtp` export and integrity reports.

## Improved and fixed
- Larger text, clearer navigation and primary actions, improved contrast, status badges and responsive store layout in both themes.
- Fixed startup log filtering for environment values after empty assignments and quoted/inline comments.
- Integrity failures show Needs attention; malformed-archive diagnostics avoid echoing decrypted parser input.
- Existing archive compatibility, execution approvals and no-overwrite protections are retained.

## Validation
The final Apple Silicon build passed 23 native verification stages and 132 source/core/security tests, with zero failures or skips. Checks include packaged capture/restore/store workflows, database/Docker adapters, transfer, installed CLI, editor trust boundaries, dependency retry/collection and both desktop themes.

## Download and limits
The attached DMG is for Apple Silicon Macs (M-series), version 0.2.4. This is a development prerelease with an ad-hoc signature, without Developer ID signing or notarization. macOS may block downloaded applications.

Deduplication operates on complete files/payloads; editing a file stores its full new version. Keep the complete store and passphrase, or export a standalone `.dtp` to share one checkpoint. Integrity checks detect damage but do not repair or garbage-collect content. Desktop store restore covers files and Git; CLI component actions retain separate approvals. Physical two-Mac acceptance and trusted automatic update installation remain outstanding; automatic installation stays disabled.

This release publishes the desktop DMG only. npm publication is separate.

DMG SHA-256: `1d768003b76960e13755346282a84985db2c7ed0840146b449fa92b1d08f47cf`
