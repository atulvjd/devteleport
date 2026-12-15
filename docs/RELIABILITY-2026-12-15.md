# Functional reliability improvements — 15 December 2026

Implemented a focused reliability pass, not completion of the entire roadmap.

- Fixed late desktop progress overwriting a completed operation's status. Hosted diagnostic run 48954736815 showed status Running with cancellation hidden and the inspection console already Completed. Progress is now accepted only while an operation is active and still awaiting its result/verification. A native regression injects a delayed Running event after inspection and requires status to remain Completed. All existing retry/cancellation/restart assertions remain.
- Shared-store restore now shows the same full readiness checklist as ordinary restore, including environment, dependencies, startup guidance and storage checks. The inline checklist preserves the checkpoint inventory instead of replacing it. A native store regression verifies it is rendered.
- Destination suggestion limits now use UTF-8 bytes without splitting Unicode characters, avoiding oversized filenames for long international project names. A filesystem regression creates the proposed folder and confirms collision handling on a second suggestion.

Final fresh Apple M4 verification: **24/24 native stages and 134 tests PASS**, zero failures/skips. All recorded stage logs inspected. Checks include packaged retry with late-event injection, shared-store readiness, destination controls, existing workspace/env/startup, PostgreSQL/Docker, transfer, CLI/editor hosts, app/DMG integrity and dark/light layouts. The first gate encountered Docker stopped; its failed prerequisite logs are preserved. Docker was started and the whole gate rerun successfully; it remains running.

Preview/evidence: `dist/reliability-2026-12-15/DevTeleport-reliability-preview.dmg`, SHA-256 `47018e8a8a9da8d5a5304e068b54a56eede0c32e5553da5209679af7c8fb8405`. The source/test files were byte-verified against the isolated build in `/private/tmp/devteleport-reliability`.

These source changes are uncommitted/unpublished. Bundle version remains 0.2.5 for this separate preview, which differs from the preserved original v0.2.5 release candidate. Assign a new release version and verify remotely before publication; the earlier upload blocker and hosted failure are not claimed resolved remotely by a local pass. No installed application, project data or existing release artifact was replaced. Ad-hoc signature only; automatic executable updates remain disabled.

Remaining scope: safe store cleanup with concurrency protection; scheduled capture with explicit secret rules; desktop store database/volume approvals; chunk deduplication; portable setup recipes and actual post-install running-state readiness. See ROADMAP-0.2.5.md. This pass does not claim those features or production certification.
