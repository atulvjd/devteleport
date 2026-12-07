# Snapshot store validation — 30 November 2026

The new encrypted shared snapshot store and `fsck` are implemented in source and a separate Apple Silicon preview. Product version remains **0.2.3**. This is not the previously published v0.2.3 installer, and it has not been committed, pushed, published or assigned a new release version.

Read [SNAPSHOT-STORE.md](SNAPSHOT-STORE.md) for desktop and CLI usage, cryptography, sharing, backup and storage limits.

## Fresh results

The final isolated build on Apple M4 / 16 GiB passed **23/23 consolidated native stages**, with **132 source/core/security tests**, zero failures and zero skips. All stage logs were inspected. `npm run check` also passed in the relocated repository after applying the hash-verified source changes. No hosted CI run is claimed for this feature; the workflow now includes source and packaged store acceptance for a future authorized run.

The source suite includes 14 new store tests: deduplication across paths/renames/checkpoints, source-removal restore, encrypted bodies and metadata, wrong credentials, no reinitialization or overwrite, portable export after store deletion, formats 1/2/3 import, damaged/missing/swapped objects, damaged checkpoint metadata, concurrent captures, injected ENOSPC checkpoint publication and retry, nested-store exclusion, symbolic-link refusal, CLI exit codes, standalone archive authentication/base validation, read-only interrupted-work reporting, preservation of staged/unstaged Git state, and parser-input privacy. Several scenarios are grouped in individual tests.

The packaged desktop acceptance uses real controls and a disposable profile. It initializes a store, reviews and captures two checkpoints, verifies cross-checkpoint reuse, deletes the source, reviews/restores the selected checkpoint, exports a standalone archive, checks integrity, removes an object and verifies both the failure report and refusal to publish a restored destination. Direct IPC restore without a matching review is refused. The fixture initially stores one unique object for two identical files; the next checkpoint reuses both references and writes no new objects. Four new store layouts cover both themes at 1280 and 800 pixels, without renderer errors or horizontal overflow. Dark and light screenshots were visually inspected.

The other required native stages cover transfer, the prior readiness/environment/incremental/startup/comparison workflow, PostgreSQL including multiple versions, Docker, independent reconstruction, installed CLI, actual trusted/untrusted VS Code hosts, app source/architecture/resource integrity, mounted DMG integrity, dependency retry/cancellation/restart, real approved Python collection setup and the existing 32 visual layouts. These established adapter checks do not claim native live downloads for every language manager or physical two-Mac validation.

The installed CLI smoke test now also initializes a store, imports an archive, runs `fsck` and restores a checkpoint without a repository clone. The public-package audit passed: 34 files, 96,254 bytes, SHA-256 `1fe413d7aff32760b4902da294cb44c10234695e1f5abd58d3f8a1d3688e79f2`.

## Defects found and fixed during this work

A failed `fsck` originally showed Completed in the desktop despite an error result. It now shows Needs attention. Failed store reviews clear their stale preview, and restore/export errors identify the missing or damaged object and suggest `fsck`.

An authenticated legacy archive containing malformed metadata caused the JSON parser to echo decrypted input in the new integrity report. A disposable encrypted reproducer confirmed it. `fsck` now emits a controlled diagnostic instead of parser text; a regression test covers that case. The final build and all 23 stages were rerun after this correction. An earlier 131-test build is superseded by the final 132-test evidence.

The earlier startup log-filter privacy fix documented in [HEAVY-TEST-2026-11-30.md](HEAVY-TEST-2026-11-30.md) is preserved and included in this preview. Existing public downloads remain unchanged.

## Preview and evidence

Saved under `dist/snapshot-store-preview/`:

- `DevTeleport-snapshot-store-preview.dmg`: SHA-256 `e4a58b95e660460f2bd64c97750bb50798f13a57a4da37639f3d6a537ff806ab`.
- `devteleport-0.2.3-store-preview.tgz`: isolated local CLI package; not published to npm.
- `SHA256SUMS`, `source-hashes.json`, final build/verification/package-audit/checksum logs.
- `evidence/apple-silicon-verification.json`, all recorded stage logs, store acceptance JSON and four store screenshots, plus `ui-review/` with the existing visual suite.

Implementation/build/test execution used `/private/tmp/devteleport-cas` with the relocated repository's installed dependencies. Raw logs retain those execution paths. Applied feature files were byte/hash-verified against that build copy, without overwriting newer repository work. Published installers, existing app installations and user project data were preserved.

## Limits and release work

Whole-payload deduplication reduces repeated content storage; a changed byte in a large file stores a complete new object. Captures still scan and stage a full encrypted archive, so no capture-speed or peak-disk-use improvement is claimed. Shared objects must be retained with checkpoint metadata. `fsck` detects damage; it neither repairs nor garbage-collects content. Run it without active writers for a stable inventory. Keep separate backups.

Desktop store restore currently restores files and Git. CLI store restore retains the existing explicitly approved database, volume and dependency-install options; existing adapter tests passed, but store-specific live database/volume restoration remains unverified.

The app uses an ad-hoc seal, not Developer ID signing or notarization. Physical two-Mac acceptance, trusted update installation/restart recovery, fresh downloaded-install acceptance and a new hosted CI run remain separate release requirements. Automatic updates remain disabled. Assign a new version and perform authorized release preparation before public distribution.
