# Encrypted shared snapshot store (v0.2.4)

A store keeps one encrypted object per unique file, database dump or volume payload, shared by its checkpoints. Renaming or copying an unchanged file reuses the same object. Each checkpoint has its own encrypted inventory and Git metadata. A checkpoint restores without the original project or a separate base archive, provided all of its referenced store objects remain available.

This feature is included in the v0.2.4 desktop build and source CLI. Previously published npm packages do not contain these commands.

## Desktop

Open **Snapshot library → Shared snapshot store**. Enter a new folder path and a passphrase of at least 12 characters, then initialize it. To reuse an existing store, browse to its folder, enter its passphrase and unlock its checkpoints.

Checkpoint capture uses the workspace, name, component, exclusion and environment-file selections from **Capture**. Review before capturing; changing options requires another review. The result shows newly stored bytes and reused references.

Select a checkpoint and a new destination folder, review, then restore files and Git. The desktop store controls restore files and Git only; use the CLI for approved database/volume restoration. Dependency setup and project startup retain their separate review and execution approvals. **Export standalone snapshot** produces a full encrypted `.dtp` file that can be shared and restored without the store. **Check integrity** checks every checkpoint and stored object and displays missing or damaged content. Passphrases are not saved in settings.

## CLI

Use Node.js 24 or later. In a source checkout, replace `devteleport` below with `node apps/cli/main.ts`; these commands will be available in a future published CLI. Commands prompt for the passphrase without showing it. The same passphrase unlocks the store and imported/exported archives; changing passphrases is not supported by these commands.

```sh
devteleport store-init /path/to/new-store
devteleport store-capture /path/to/project --store /path/to/new-store --name first --dry-run
devteleport store-capture /path/to/project --store /path/to/new-store --name first
devteleport store-list /path/to/new-store
devteleport fsck /path/to/new-store

# Use a complete checkpoint ID returned by capture/list.
devteleport store-restore CHECKPOINT_ID --store /path/to/new-store --target /path/to/new-folder --dry-run
devteleport store-restore CHECKPOINT_ID --store /path/to/new-store --target /path/to/new-folder
devteleport store-export CHECKPOINT_ID --store /path/to/new-store --target /path/to/portable.dtp

# Import existing archives; format 3 additionally needs its exact full base.
devteleport store-import /path/to/portable.dtp --store /path/to/new-store
devteleport store-import /path/to/incremental.dtp --store /path/to/new-store --base /path/to/full-base.dtp

# Standalone archive integrity checks also support formats 1, 2 and 3.
devteleport fsck /path/to/portable.dtp
devteleport fsck /path/to/incremental.dtp --base /path/to/full-base.dtp
```

Capture supports the existing explicit database/volume includes, exclusions, environment selection, `--include-ignored` and `--exclude-generated`. A store nested inside the captured workspace is excluded automatically. Store captures do not use `--base`; their checkpoints share objects directly.

Restore uses the existing no-overwrite engine, verification, recovery and explicit execution approvals. For example, dependency installation still requires `--install --approve-execution`; database and volume restoration require their existing flags and a trusted destination mapping. Dry-run does not execute those actions. Store restore dry-run does create and remove an encrypted temporary archive for verification.

`fsck` exits 0 when all checked content is valid, 2 when content checks fail, and 1 for an operational error such as an inaccessible store or incorrect passphrase. It is read-only. Pending work and authenticated unreferenced objects are warnings, since another capture might be running. Run checks while writers are idle for a stable result; no locking against concurrent external changes is promised.

## Storage and limits

The store uses SHA-256 content IDs, scrypt-derived keys and AES-256-GCM encryption with per-content keys and random nonces. Authentication binds each item to its store, ID, type and size. File bodies and checkpoint metadata are encrypted. Object filenames reveal content hashes and equality within a store; this is not a promise to hide that information.

Publication uses new files and atomic no-overwrite hard links. Existing objects are authenticated before reuse. An incomplete capture cannot publish a complete checkpoint before its objects are written. A failed capture may leave unreferenced encrypted objects or private work directories; `fsck` reports these without deleting them. Abrupt failures in the established archive engine may leave private plaintext recovery staging as documented in the security guide. Retain backups; integrity checks detect damage and do not repair it or guarantee recovery after storage failure.

Keep the entire store and passphrase. Copying one checkpoint metadata file is insufficient. Deleting a shared object can break multiple checkpoints. Export a standalone archive before sharing a single checkpoint. Explicit deletion is available in 0.2.7. No automatic orphan collection, chunk-level deduplication or remote synchronization is implemented.

Deduplication works on complete payloads. Editing one byte of a large file stores another full version. Captures still scan the project and produce an encrypted intermediate full archive; restore/export reconstruct a full encrypted archive. Storage savings do not imply faster capture or reduced peak temporary disk usage. Existing archive limits remain, and integrity enumeration is capped at 100,000 checkpoints and 100,000 objects. Filesystems must support hard links. This feature does not add universal migration, process-memory capture, notarization or automatic updates.

## Checkpoint cleanup

Use a local filesystem with hard links and directory sync. Back up the entire store, including work records. Stop older clients before deletion. In Snapshot library, list checkpoints, choose one, preview deletion and verify its name and ID. The second confirmation is permanent. Shared content is retained. Use the integrity check to find incomplete work.

The CLI accepts full checkpoint IDs. Replace STORE, ID and TOKEN with your location, checkpoint and current preview planId. Omission of approval or use of --dry-run always previews deletion.

```sh
devteleport fsck STORE
devteleport store-list STORE
devteleport store-delete ID --store STORE
devteleport store-delete ID --store STORE --plan-id TOKEN --approve-cleanup
devteleport fsck STORE
```

If the store changes, repeat the preview and review the new estimate. An unrelated interrupted capture blocks cleanup. Preserve its work directory for diagnosis. Do not remove objects by hand.

### Interrupted cleanup

1. Close all writers. Run fsck with the store passphrase. Check coordination, interruptedCleanup, missing and corrupt. Stop on damage and recover from an independent backup.
2. For an abandoned local lease, use the exact filename reported under coordination with `devteleport store-unlock STORE LEASE --approve-cleanup`. This authenticates the store and refuses active, foreign or unverifiable owners. Never force unlock based on age. A stranded gate, invalid lease or unknown host needs offline investigation. Keep a copy and use a verified backup if ownership cannot be proven.
3. Repeat fsck. For an interrupted ID, use **Review interrupted cleanup** or preview with store-delete even if the checkpoint is no longer listed. Verify the revised plan before confirming. Retry recomputes references and counts only bytes removed by this attempt.
4. Recheck integrity and restore a surviving checkpoint into a fresh folder. A cleanup failure after metadata removal does not roll the checkpoint back.

See [implementation and limitations](RELIABILITY-0.2.7.md) for locking and accounting.
