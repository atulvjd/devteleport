# DevTeleport v0.2.6 release validation

Final versioned native Apple Silicon build passed **24/24 stages and 134 tests**, zero failures/skips. All recorded stage logs inspected. Includes packaged late-progress regression, store readiness, Unicode destination coverage and existing transfer, DB/Docker, dependency recovery, CLI/editor hosts and visual/integrity checks. Source parity checked against isolated build.

Artifact: `dist/releases/v0.2.6/DevTeleport-v0.2.6-apple-silicon-unsigned.dmg`, SHA-256 `2cadb4a76ea1adfe8d221f5d784ce3d1bc5aac7ec39720da6f8d045a112b786e`. ARM64, bundle identifier `dev.devteleport.desktop`, version 0.2.6. Ad-hoc signed, without Developer ID/notarization. Existing releases, draft v0.2.5, installations and project data preserved.

User authorized focused commits, push and GitHub DMG release. Prepared as a development prerelease. npm publication separate. Remaining roadmap is not included; trusted automatic installation stays disabled. Hosted CI and uploaded digest must be checked before claiming remote success.

## Publication

**v0.2.6 publication confirmed.** [GitHub prerelease](https://github.com/atulvjd/devteleport/releases/tag/v0.2.6) is public with the single final DMG. GitHub reports uploaded size 121,428,382 bytes and SHA-256 `2cadb4a76ea1adfe8d221f5d784ce3d1bc5aac7ec39720da6f8d045a112b786e`, matching the locally verified artifact. Hosted applications, integrations, Intel Mac core and Linux core passed; Apple Silicon core was cancelled, and the incomplete job was rerun. Do not claim all hosted jobs passed until that rerun completes. Local final gate remains 24 stages/134 tests PASS. Old v0.2.5 draft preserved; npm unchanged.

