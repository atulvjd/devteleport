# DevTeleport v0.2.4 release validation

Final native Apple M4 build: **23/23 stages and 132 tests PASS**, zero failures/skips. All recorded stage logs inspected. Coverage includes shared store, privacy, packaged workflows, database/Docker, transfer, CLI/editor hosts and visual layouts.

Artifact: `dist/releases/v0.2.4/DevTeleport-v0.2.4-apple-silicon-unsigned.dmg`, SHA-256 `1d768003b76960e13755346282a84985db2c7ed0840146b449fa92b1d08f47cf`. Version 0.2.4, ARM64, bundle ID `dev.devteleport.desktop`, ad-hoc signed without Developer ID/notarization. Evidence and checksums saved beside the installer. Source files were verified against the isolated build.

Prepared for the user-authorized GitHub prerelease in atulvjd/devteleport. npm is not published by this operation. Physical two-Mac, fresh downloaded installation, signing/notarization and secure update acceptance remain outstanding. Automatic installation stays disabled. Earlier preview and public release artifacts are preserved.
