# DevTeleport 0.2.7 stress verification · 30 December 2026

**Expanded beta testing recommended.** Apple M4, 16 GiB, native ARM64. Local DMG SHA-256 `504be984ab86fe28b236f0483c8d433b9522e8a6f59243a5a686499a0f3a9f35`. Use this rebuild in place of the earlier 0.2.7 file. This test run preceded publication and hosted CI.

## Defect found and fixed

The earlier app treated a variable as configured if any declaration in its environment file was populated. A later blank override incorrectly passed review. Reproduced the failure in the packaged backend and in a regression test. The scanner now tracks presence according to the final assignment per file. Tests cover both orders, CRLF, export syntax, comments and quoted blanks. No value appears in the review fixture. Application-specific precedence across different files or external environment sources is outside this guarantee.

## Final results

| Workload | Result |
|---|---|
| npm run verify:apple-silicon | 24/24 stages, including all 150 core tests, no skips. Live Docker and PostgreSQL used the previously pinned local images. |
| node scripts/extreme-027.mjs | Five generations of 5,000 Unicode filenames. Six competing CLI deletions produced one successful deletion. Compared all 20,000 surviving files byte for byte after removing the source. Last deletion left zero object bytes, work entries or leases. |
| Same script | 12 truncations and 12 altered archives rejected with no destination created. Five rounds of six concurrent restore calls yielded one winner each with correct contents. |
| node scripts/extreme-boundaries.mjs | 50,048 generated files triggered a safe refusal. Exclusion allowed capture and independent restore with the opted-in environment file. Final blank detected. All 50 simultaneous stalled loopback HTTP probes reported unavailable. |
| Recovery, store cleanup, lock and release-failure tests | 18/18 in each of five rounds, including forced process termination, disk faults and cleanup retries. Repeated runs overlap the main suite. |
| DEVTELEPORT_BENCH_MIB=4096 node scripts/benchmark.mjs | 4 GiB repeated random block, format 2, original removed before restore. SHA-256 matched. Capture 18.97 s, restore 21.49 s under load. Peak worker RSS about 222 MiB and 192 MiB respectively. |
| Packaged scripts/desktop-benchmark.mjs | 256 MiB capture 1.13 s. Startup to welcome screen 2.04 s. Aggregate sampled working set 583 MiB, potentially double-counting shared pages. |
| Packaging | Compiled backend matched the packaged backend. DMG integrity and all four artifact checksums passed. |

The local logs are in dist/evidence/extreme, including store-final.log, boundaries.log, large-final.log, ui.log, env-before.log, env-after.log and recovery-1 through recovery-5. The preliminary store.log used milliseconds despite its seconds label. Use store-final.log for timing. The original installer is preserved under pre-fix.* for comparison.

All stress workloads used temporary fixtures. Measurements are individual runs under overlapping load, not service guarantees. They do not establish physical power-loss durability, maximum archive capacity, two-device performance, Apple distribution trust or hosted CI compatibility. See the [engineering report](RELEASE-0.2.7.md) for details.
