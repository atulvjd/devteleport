# DevTeleport v0.2.5 release validation

Final versioned Apple Silicon build passed **24/24 stages and 133 tests**, zero failures/skips. Packaged destination suggestions, readiness, existing store/capture/restore/transfer, DB/Docker, CLI/editor hosts and visual checks passed; stage logs inspected. The initial run failed only an assertion expecting the former readiness heading; updated that assertion with all content/behavior checks retained and reran the entire gate successfully. Initial evidence retained.

Artifact: `dist/releases/v0.2.5/DevTeleport-v0.2.5-apple-silicon-unsigned.dmg`, SHA-256 `4a3f7770c89dbd43a086f6d94aca6ed8d270615bd7cc4c8c01b62b72b2b4fa09`. Version 0.2.5, ARM64, app ID `dev.devteleport.desktop`, ad-hoc signature without notarization. Existing releases and installations preserved. Evidence saved beside DMG.

Prepared for authorized GitHub prerelease; npm is separate. Includes only the first roadmap increment: destination suggestions and a pre-restore readiness summary. Remaining items in ROADMAP-0.2.5.md are not implemented. No physical two-Mac or trusted automatic-update installation certification.

## Publication state

**v0.2.5 publication blocked — 12 December 2026.** Implementation and release commits are pushed through `0e122eb`. GitHub draft release ID 479201425 exists, but no DMG asset was registered: gh and explicit-length curl HTTP/1.1/HTTP/2 uploads timed out, with measured throughput about 27–34 KB/s. Do not claim v0.2.5 is public. Verified local DMG remains `dist/releases/v0.2.5/DevTeleport-v0.2.5-apple-silicon-unsigned.dmg`, SHA256 `4a3f7770c89dbd43a086f6d94aca6ed8d270615bd7cc4c8c01b62b72b2b4fa09`. Local gate passed 24/24 stages and 133 tests. Hosted [run](https://github.com/atulvjd/devteleport/actions/runs/48938301601) failed in desktop-setup-retry.mjs:168 after its 150-second finish wait; this remote failure remains unresolved and must not be represented as a pass. Retry upload only after inspecting the existing draft; verify asset digest before publishing.

