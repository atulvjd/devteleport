# Reliability architecture · 0.2.7

## Starting point

The implementation started on main at 5658537 with a 0.2.6 application and unfinished preview, lease and installation evidence changes. Source was reconciled with the separate development copy. The application, CLI, tests and documentation live together. The coursework planning repository is separate.

## Store invariants

Store format 1 contains encrypted full inventories with external payloads. Capture and import publish objects first and checkpoint metadata last. Paths, database dumps and volumes share the same checksum namespace. A repeated reference within one checkpoint counts once for ownership. A surviving owner always prevents deletion. Transfer uses independent archives. Export holds a shared lease until the archive is complete. Restore retains one throughout reconstruction.

New operations serialize lease acquisition with a short directory gate. Readers and writers can share leases. Cleanup takes an exclusive lease before recalculating the plan. Release removes the unique lease file. Read-only preview and fsck take no lease and may see a moving inventory. They authorize nothing. No protection is claimed against external filesystem mutation, older clients or other hosts.

Preview authenticates each inventory, checks consistent object sizes, checks retained object types and lengths and authenticates selected objects. Full fsck is needed to detect equal-length damage in unrelated objects. The token binds the canonical location, store identity, selected ID, encrypted inventory revisions, recovery state, exclusive set and pending operations. Execution checks it again under exclusion. There is no general orphan collector.

Before unlinking the selected metadata, the worker hard-links it into work/delete-ID and syncs work. It syncs snapshots after removal, unlinks only exclusive objects, syncs affected shards and removes the recovery record last. The record is the original authenticated metadata. Retry tolerates already absent exclusive payloads only after metadata removal. New owners are protected on retry. A crash during gate creation or a malformed lease can require offline recovery. Filesystem sync is not certification against physical power failure.

fsck counts logical file bytes in the normal store layout, including metadata, with hard links counted once. Object bytes are encrypted lengths. The removal estimate and actual values exclude metadata and only credit last file links. Filesystem allocation, compression, snapshots and open handles can change actual free space. Orphan bytes are unknown on corruption. Preview cost scales with aggregate inventory references and selected payload bytes. Full fsck also authenticates all object data.

## Readiness and retry

Setup retains command, manager, timestamps, duration, exit evidence when available, retry context and selected package state. Desktop keeps up to five recent terminal installation reports for the current root. Startup observations are scoped to the operation. Checks carry an ID, timestamp, method, diagnostic, status and retry hint. Missing evidence remains unknown. Runtime discovery reuses native tool probes across supported ecosystems. Node and supported Python constraints are compared. Other exact constraints need manual confirmation.

Configuration uses names and nonblank assignments. Live scans skip symbolic links and generated directories. Values are not included in checks. Project logs remain filtered best effort and should be reviewed before sharing. Service probes are opt-in, bounded and read-only. Startup uses the reviewed command and supervised child process. The health probe is independent of process output, retries for about 15 seconds and stops on exit. A port can change owners after preflight. There is no continuous monitoring, universal health guarantee or cross-client process registry.

See [cleanup](SNAPSHOT-STORE.md#checkpoint-cleanup), [readiness](WORKSPACE-READINESS.md#after-restoring) and [test evidence](RELEASE-0.2.7.md).
