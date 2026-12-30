## Large projects can finish startup review

DevTeleport v0.2.8 fixes a problem that could stop you from starting a project after a successful restore. In v0.2.7, a workspace with exactly 50,000 entries could restore correctly and then show “Setup scan exceeds 50,000 entries” or “Environment review exceeds 50,000 entries.”

Both scanners now exclude the root `.devteleport` directory that DevTeleport creates during restore. The limit stays at **50,000 workspace entries**, including files and folders.

### If you hit this error

Open the existing restored folder in v0.2.8 and repeat the review. You can keep your current snapshot, restored files and recovery metadata. If the workspace itself exceeds the limit, exclude generated dependencies and build caches when capturing or choose a smaller project.

### Verification

All 151 local core tests passed with zero skips. Using the backend extracted from this DMG, we captured 50,000 files, removed the source and compared every restored file with its expected contents. Startup and environment review both passed. Both refused the workspace after we added a 50,001st user file.

### Download for Apple Silicon

Use **DevTeleport-0.2.8-apple-silicon-unsigned.dmg** on an Apple M-series Mac. This prerelease has an ad-hoc signature and lacks Apple Developer ID signing and notarization. macOS may block launch. Keep an independent backup when testing.

**SHA-256**

```text
f6607b0dddb686eb5a22190f29ab92f3571b11fabfa882329de0e44d08cb483d
```

[Compare changes from v0.2.7](https://github.com/atulvjd/devteleport/compare/v0.2.7...v0.2.8)
