# DevTeleport for Windows and Linux

These are unsigned x64 test builds on the Windows and Linux branch. The existing macOS release is unchanged.

## Install

Download the matching installer artifact from the [native installer workflow](https://github.com/atulvjd/devteleport/actions/workflows/desktop-native.yml). Extract the downloaded ZIP first. Match the installer SHA-256 against the corresponding installation step in the workflow log.

- **Windows x64** — Run the setup EXE as your normal user. Open DevTeleport from Start. Windows may warn about an unknown publisher. Use only a trusted build and follow your device policy.
- **Ubuntu 24.04 x64** — From the extracted directory, run `sudo apt install ./DevTeleport-0.2.9-linux-amd64.deb`. Launch DevTeleport from the application menu or run `devteleport-desktop` in a graphical session. Other Debian-family distributions are unverified.

The desktop bundles its own runtime. Install Git separately for Git workspaces. For approved npm installs and startup, install Node.js 24 with npm and restart DevTeleport. Database, Docker and direct transfer features depend on their respective local tools. Use a private local folder on NTFS or a Linux filesystem that supports hard links. Avoid shared directories for staging, restored data, and pairing files.

## First transfer

1. Capture a small test project. Keep secrets excluded unless required. Store the passphrase separately.
2. Copy the encrypted .dtp file to the other computer. Choose a new destination and review before restoring. Files-only restore does not launch scripts.
3. Verify the restored project. Review dependency commands before approval. Reinstall platform-specific dependencies on the destination.

Windows cannot represent all POSIX mode bits. DevTeleport checks the Windows file read-only attribute and exports owner-only permissions from Windows. Review executable permissions on Linux after restoring a Windows project. Avoid symlinks, junctions and Windows-reserved names for portable snapshots. Windows shared-store deletion and abandoned lease recovery are unavailable because their durability checks require directory syncing. Keep the existing store intact.

## Build and test

Use Node.js 24 on the target OS. Run `npm ci`, `node node_modules/electron/install.js`, `npm run check`, then `npm run package:desktop -- --publish never`. Install the file from dist/desktop in a clean test environment. Set DEVTELEPORT_APP_BINARY to the installed executable and run `node scripts/desktop-portable.mjs`. This test uses a temporary Git repository, synthetic secrets and local npm lifecycle scripts. The workflow also exchanges synthetic format 1 and format 2 snapshots among macOS, Linux and Windows. This checks archive portability separately from physical network transfer.
