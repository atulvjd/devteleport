# DevTeleport 0.2.7 · Apple Silicon prerelease

## Free space without losing the next checkpoint

In Snapshot library, select a checkpoint and choose **Preview checkpoint deletion**. Review exclusive and shared objects and the estimated encrypted bytes. Confirm only if the checkpoint is expendable. Other checkpoints retain their shared content. A changed inventory invalidates the plan. Use [the cleanup guide](SNAPSHOT-STORE.md#checkpoint-cleanup) for recovery.

## Find out what still needs attention

Review startup after a verified restore. The checklist separates restore evidence, setup, tool versions, configuration, service access and launch. Installation attempts record manager evidence and timing. Retry failed packages in the same folder. Configuration review shows variable names without printing values. If the same variable appears twice in a file, a final blank assignment clears the earlier value for readiness checks.

Service checks require a trusted external mapping and approval. An optional local health port enables a bounded HTTP check during approved startup. A process can start successfully without returning a successful health response. See [readiness](WORKSPACE-READINESS.md#after-restoring).

## Before trying it

Use a disposable copy or keep an independent backup. Close older clients and avoid network or synchronized stores. This release retains the existing archive and store formats. Deletion is permanent. The local Apple Silicon build lacks Developer ID signing and notarization. No automatic installer or new remote service was added. See [validation](RELEASE-0.2.7.md) before distribution.
