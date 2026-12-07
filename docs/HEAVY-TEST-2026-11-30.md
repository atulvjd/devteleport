# DevTeleport heavy test — 30 November 2026

## Verdict

The public v0.2.3 DMG delivers the tested file/Git capture, independent restore, incremental-storage, comparison and approved dependency/startup workflows. A new adversarial test found a startup log-privacy defect. The fixed source and a separate packaged preview pass the reproductions, but the public v0.2.3 DMG still contains the defect. Production distribution remains incomplete because Gatekeeper rejects the ad-hoc-signed app.

## What was actually tested

Downloaded the public v0.2.3 DMG from GitHub, checked its SHA-256, mounted it read-only and copied its exact app into a disposable test workspace. Existing installations and release downloads were preserved. The source checkout was clean before applying the discovered fix.

- DMG SHA-256 `e46fde91ebb8077f1d7f3a7c35474cca41fe8a4ba740557eac69ef659e238ff0`
- Test host Apple M4, ARM64, 16 GiB RAM, Node v24.21.0
- App code/resource integrity passed strict deep signature verification
- Gatekeeper assessment rejected the app
- Fresh public npm check returned `latest=0.2.2`, while the tested desktop release is v0.2.3

The standard native verification ran against the exact app extracted from the downloaded DMG. All **22 stages passed**, including **116 core/security tests** with zero failures and zero skips. These are fresh results. The gate also exercised PostgreSQL, PostgreSQL 15-to-16 restoration, Docker volumes, independent restore, TLS/update checks, editor hosts, packaged desktop behavior, dependency retry/collection and visual layouts. Source-oriented gate stages used the matching checkout, while packaged stages used the downloaded app.

## Extra stress and failure tests

| Scenario | Released v0.2.3 result |
| --- | --- |
| 1 GiB binary plus 8,000 small files, Unicode filename, executable mode, empty file and symlink | Passed capture, source deletion, independent restore and archive-backed verification |
| Four rounds of incremental edits against one full base, including deletions, links and permissions | Passed |
| Missing/wrong/modified base, wrong password, flipped/truncated delta | Refused safely before destination publication |
| Nested Git-ignored `.env` selection with unselected env/cache exclusions | Passed, with values absent from review output |
| Concurrent captures using the same output name | Exactly one succeeded and the archive stayed valid |
| Existing restore destination and escaping symlink | Refused and preserved existing data |
| Sparse file of 16 GiB plus one byte | Refused without publishing an archive |
| 50,001 filesystem entries | Refused without publishing an archive |
| Injected ENOSPC during incremental reconstruction | Private authentication/reconstruction stages removed, source archives unchanged, clean retry passed |
| Known environment values in startup logs after blank assignments or comments | Failed, described below |

There were **12 additional case executions**, with **8 passing and 4 failing**. The four failures reproduce one log-filter defect through three syntax patterns. The blank-assignment reproduction appears in both the broad and focused suites. The three limit/recovery cases are included in those counts.

## Measurements

The 1 GiB fixture contained 8,046 saved entries in total. Its full archive was 1,075,708,697 bytes.

| Measurement | Observed result |
| --- | --- |
| Capture 1 GiB plus 8,000 small files | 13.59 seconds |
| Restore that workspace after deleting its source | 4.08 seconds |
| Full base in the incremental fixture | 33,555,909 bytes |
| Final incremental archive against that base | 2,032 bytes |
| Desktop startup in a fresh disposable profile | 397 ms |
| Desktop capture of a separate 256 MiB fixture | 1.04 seconds |
| Two-animation-frame latency during capture | 12–33 ms |
| Peak sampled aggregate Electron working set during that capture | About 569 MiB |

Archive-backed verification passed after restoration. These are observations from this Mac with OS caches and other validation work active. The 1 GiB binary repeats a random 1 MiB block, and format 2 stores it uncompressed. The desktop memory figure sums working sets across processes and may double-count shared pages. Incremental archive-size savings do not establish faster capture, since capture still scans, hashes and stages the workspace.

## Defect found and fixed locally

Startup filtering collected incorrect secret strings from common `.env` syntax. These three cases exposed an otherwise known value when the launched project printed it:

```dotenv
EMPTY=
CUSTOM_VALUE=private-fixture

CUSTOM_VALUE=private-fixture # explanatory comment
CUSTOM_VALUE="private-fixture" # explanatory comment
```

In the first case, `\s*` after `=` crossed into the next line. In the other cases, the collected string retained trailing comment text instead of matching the application's printed value. The reproduction used disposable fixture values.

The fix keeps assignment whitespace on one line, recognizes quoted values and removes unquoted trailing comments before collecting values for display filtering. It retains raw values as additional masking candidates. The regression tests cover LF, CRLF, double/single quotes and a literal hash inside quotes. This remains best-effort filtering and does not establish universal secret detection.

Files changed:

- `packages/core/startup.ts`
- `tests/workspace-next.test.ts`
- `scripts/desktop-workspace-next.mjs`

Post-fix checks passed:

- Strict type/syntax checks
- **118 core/security tests**, zero failures and zero skips
- All three focused privacy reproductions
- All six broad heavy-test cases after the initial blank-assignment correction
- A separately built fixed app's full desktop feature workflow, using a blank assignment followed by a quoted/commented secret
- Actual HTTP startup, live log filtering, local URL display and process termination after cancellation

The final quote/comment correction was checked with the focused privacy tests, the 118-test suite and the packaged workflow. Archive/runtime code was unchanged by that final correction.

The fix is in the local source checkout and rebuilt backend. It is **uncommitted and unpublished**. The separate fixed preview retains version 0.2.3 and ad-hoc signing. No GitHub asset was replaced, and no npm publication or push occurred during this audit.

## Distribution and unverified promises

Gatekeeper rejected the downloaded app even though signature integrity passed. Developer ID signing, notarization and downloaded-app acceptance remain necessary for trusted public installation.

Only one physical Mac was available. TLS and same-host two-app tests do not prove physical two-Mac discovery, transfer, sleep/wake recovery or a friend's fresh-install experience. Existing hosted CI evidence is historical and was not rerun by this audit. Live library installation has not been certified for every listed SDK/framework. Runtimes, SDKs, credentials and some service configuration still need destination setup. Guided startup supports detected Node package scripts.

The public npm package is still v0.2.2. Installing `devteleport@latest` does not provide the v0.2.3 desktop additions.

## Evidence and reproducibility

Saved evidence lives in `dist/heavy-test-2026-11-30/`:

- `summary.json`
- `evidence/public-release.json`
- `evidence/released-gate.json` and `verify-*.log`
- `evidence/heavy-released-engine.log` and `heavy-released-measurements.json`
- `evidence/released-limits-recovery.log`
- `evidence/privacy-released.log` and `privacy-fixed.log`
- `evidence/fixed-core-suite.log`
- `evidence/desktop-performance.json`
- `evidence/fixed-desktop-acceptance.log`
- `heavy.test.mjs`, `startup-privacy.test.mjs`, `limits-recovery.test.mjs`
- `fixed-preview/DevTeleport.app`

The standalone audit scripts take `AUDIT_BACKEND` pointing to a compiled backend directory. They create and remove disposable fixtures. Docker Desktop was started for the integration tests and remains running.
