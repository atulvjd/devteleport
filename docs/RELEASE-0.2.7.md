# DevTeleport 0.2.7 engineering report

**Recommendation — ready for expanded beta testing.** The M4 run passed all 24 local verification stages including 150 core tests with zero failures or skips. Docker fixtures used existing ARM64 images after registry downloads stalled. These results cover local testing before publication.

## Repository and design review

The starting checkout was main at 5658537facfbdc876076b2dd31546fa44164be50. The existing 0.2.6 checkout included uncommitted preview, lock and installation changes. The integrated source now identifies as 0.2.7. The app ID remains dev.devteleport.desktop. No new production dependency or store migration was introduced.

[Storage and readiness architecture](RELIABILITY-0.2.7.md) describes the reference graph, lease ordering, authenticated recovery marker and evidence model. The original archive format and no-replacement restore engine remain in use. The CLI adds store-delete, store-unlock, check-services and an optional health port on run-project. Installation and startup results add evidence fields. Restore and startup retain separate approvals.

## Checkpoint safety

Preview and confirmation rebuild the graph from every authenticated checkpoint. An exclusive lease excludes cooperating captures, imports, restores, exports and other cleanup operations. A durable link to the encrypted inventory precedes removal of the original. Cancellation or termination can leave a resumable operation. A new preview after interruption accounts for newly referenced content. No general orphan sweep occurs. The tests cover unchanged preview hashes, repeated references, stale plans, competing operations, failed links and unlinks, empty inventories, damaged objects, re-import, forced termination, dead lease recovery and survivor restoration. Read the [recovery procedure](SNAPSHOT-STORE.md#interrupted-cleanup) before deletion.

## Readiness and security

The live environment scan now distinguishes configured assignments from empty values. Installation records include manager, version, command, elapsed time and observed exit evidence. The ten checks keep file restoration, installation, runtime constraints, configuration, local service checks and application health distinct. The approved HTTP probe uses a fixed local host and path, bounded requests and no redirect following. A stopped process cannot retain current health evidence. Optional service checks do not launch services. No credentials are needed in command arguments. Keep private mappings and archives out of version control.

The tests include actual npm installation, a failed first launch and a healthy retry after export/import, failed service probes, unsupported checks, incompatible runtimes, incorrect passphrases, tampering, cancellation, filtered logs, retry selection and denial of unapproved execution. The packaged desktop exercised deletion preview and ten readiness rows. Final destructive confirmation was exercised through the backend, not a manual native dialog. Separate VS Code tests exercised normal and untrusted workspaces.

## Verification

Host was an Apple M4 with 16 GiB RAM and Node 24.21.0. The 30 December rerun used the rebuilt desktop after fixing duplicate environment assignments. The new installer supersedes the earlier build. See [stress results](EXTREME-0.2.7.md). The 24-stage report and individual logs are in dist/evidence. Do not sum overlapping runs.

| Command | Discovered | Passed | Failed | Skipped |
|---|---:|---:|---:|---:|
| npm run verify:apple-silicon (stages) | 24 | 24 | 0 | 0 |
| npm test within native run | 150 | 150 | 0 | 0 |
| npm test before the duplicate-key regression | 149 | 149 | 0 | 0 |
| node --test tests/store-cleanup.test.ts before concurrency additions | 5 | 5 | 0 | 0 |
| node --test --test-name-pattern='exclusive deletion refuses' tests/store-cleanup.test.ts | 3 | 3 | 0 | 0 |
| node --test tests/verification.test.ts | 5 | 5 | 0 | 0 |
| npm run test:transfer | 3 | 3 | 0 | 0 |
| npm run test:updates | 1 | 1 | 0 | 0 |
| npm run test:postgres | 1 | 1 | 0 | 0 |
| npm run test:pg-versions | 1 | 1 | 0 | 0 |
| npm run test:docker:live | 3 | 3 | 0 | 0 |
| npm run test:docker | 1 | 1 | 0 | 0 |
| npm run test:full | 1 | 1 | 0 | 0 |
| npm run test:e2e | 1 | 1 | 0 | 0 |

The following checks report workflow success without individual test counts. All passed.

- Native ARM64 host check, npm run check and npm run test:desktop.
- npm run test:desktop:transfer and npm run test:desktop:workspace.
- node scripts/desktop-store.mjs and node scripts/desktop-destinations.mjs.
- npm run package:cli, npm run test:package and npm run package:extension.
- npm run test:vscode with the packaged VSIX in both trusted and untrusted modes.
- node scripts/architecture.mjs and node scripts/verify-distribution.mjs.
- Packaged Electron runs of desktop-smoke.mjs, desktop-setup-retry.mjs, desktop-dependency-collection.mjs and desktop-visual.mjs.
- npm run checksums and shasum -a 256 -c dist/SHA256SUMS verified the DMG, ZIP, CLI archive and VSIX.

The first run lacked a Docker socket. After approval Docker Desktop started, but a fresh PostgreSQL pull timed out and stalled downloads were cancelled. Those failed attempts are preserved in dist/evidence/before-docker.* and registry-attempt.*. The final run used local PostgreSQL 15 and 16 Alpine and Python 3.13 Alpine images. Each matched a digest recorded from the local cache and the expected Linux ARM64 platform. This establishes which images ran, not that they are current upstream. All live database, named-volume and Compose assertions ran. The separate approved service probes confirmed SELECT 1 and a volume name while leaving application access unknown. See approved-probes.log and docker-extra.log.

For local replay, set DEVTELEPORT_TEST_IMAGE_DIGESTS to the JSON mapping below before npm run verify:apple-silicon. Missing and mismatched pins were separately tested and rejected. Without that variable the tests still require a fresh Docker pull. Hosted CI was not run.

```json
{"postgres:15-alpine":"postgres@sha256:d8b7ec839863b06e7767043b78fe457abac4a467d515669f33db72fa6a232f0d","postgres:16-alpine":"postgres@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6","python:3.13-alpine":"python@sha256:b47659d21a60135f52f162f9a9234784dcef99bdbaf6cd57c8486bfd0eddb29d"}
```

## Measurements and compatibility

One local run of node scripts/benchmark-reliability.mjs used two 100-file checkpoints, 16 KiB files, 110 distinct objects and 90 shared objects. Full scan took 107.51 ms, preview 73.46 ms and deletion including revalidation 90.32 ms. Ten removed objects accounted for 164,160 encrypted bytes, matching the estimate. Startup review took 120.19 ms and a single HTTP probe 2.8 ms. These are single samples, not percentiles or large-store claims. See dist/evidence/reliability-benchmark.json.

The regression suite covered legacy format 1, streaming format 2, incremental format 3, independent restores, Git state and imported checkpoints. No claim is made for other archive formats. The DMG passed code and resource integrity checks with an ad-hoc seal. SHA-256 is 504be984ab86fe28b236f0483c8d433b9522e8a6f59243a5a686499a0f3a9f35.

## Remaining limits

Use cooperating local clients only. No physical power-cut, two-Mac, Developer ID, notarization or independent hosted CI evidence was collected. Recovery cannot prove ownership of a malformed lock or abandoned gate. Post-install verification beyond manager outcomes is limited to npm path hints. Exact runtime constraints outside supported Node and Python ranges and application-specific business readiness require further validation. Startup history is operation-scoped. A response on the chosen port does not establish process ownership. No automatic update installation was enabled.

## Changed files

- Storage and supervision in packages/core/store.ts, store-lock.ts and processes.ts.
- Readiness in packages/core/environment.ts, setup.ts, startup.ts and verification.ts.
- User interfaces in apps/cli/main.ts and apps/desktop/index.html, main.cjs and renderer.js.
- Version and suite registration in package.json, package-lock.json and apps/vscode-extension/package.json.
- Docker fixtures in tests/docker-fixture-image.ts, tests/postgres-versions.test.ts and tests/docker-live.test.ts.
- Tests in tests/setup.test.ts, store-cleanup.test.ts, store-lock.test.ts and verification.test.ts. Desktop and performance checks in scripts/desktop-store.mjs, desktop-workspace-next.mjs and benchmark-reliability.mjs.
- README, status, handoff, storage guide, readiness guide, architecture notes, release notes and this report.
