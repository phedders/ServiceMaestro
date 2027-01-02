# Bun packaging

This document covers the Bun-based builds of Service Maestro. Bun is used as a
single-file executable compiler, not as a replacement for the Node runtime in
development. The Node server still uses `better-sqlite3`; Bun builds use the
built-in `bun:sqlite` module through `packages/server/src/sqlite.ts`.

## What works

| Target | Artifact | Status |
| --- | --- | --- |
| Linux x64, glibc (deb/rpm) | `bun-linux-x64` | tested on Debian/Ubuntu |
| Linux x64, musl (Alpine/Docker) | `bun-linux-x64-musl` | tested in `alpine:3.22` |
| Linux arm64, glibc | `bun-linux-arm64` | builds |
| Linux arm64, musl | `bun-linux-arm64-musl` | builds |
| Windows x64 | `bun-windows-x64` | tested under Wine |
| Windows arm64 | `bun-windows-arm64` | builds |
| macOS arm64 | `bun-darwin-arm64` | builds (Mach-O) |
| macOS x64 | `bun-darwin-x64` | builds (Mach-O) |

`bun-darwin-universal` is not a valid Bun target. Build both macOS
architectures and combine them with `lipo` on macOS if a universal binary is
required.

Bun executables are **not static**. They are single-file executables that still
use the platform runtime:

- Linux glibc: `libc`, `libpthread`, `libdl`, `libm`
- Linux musl: the musl loader plus `libstdc++`
- Windows: the Windows system DLLs (and possibly the VC++ runtime)
- macOS: the macOS system frameworks

For this reason the Alpine image starts from `alpine:3.22`, not `scratch`, and
installs `libstdc++`.

## Docker (Alpine/musl)

`make image-bun` builds the image tagged as both `ghcr.io/phedders/servicemaestro:<version>-bun`
and `ghcr.io/phedders/servicemaestro:latest-bun`. Push both with `make publish-bun`, or locally:

```sh
docker build -f Dockerfile.bun -t service-maestro:0.12.9 .
docker run -d --name service-maestro \
  -p 8080:8080 -p 8081:8081 -p 8082:8082 \
  -v service-maestro-data:/data \
  -e SM_ADMIN_PASSWORD='change-me' \
  -e SM_OUTPUT_TOKEN='change-me-too' \
  service-maestro:0.12.9
```

The image contains one server executable plus the control and display assets.
The effective runtime size is about 160 MB before ffmpeg; roughly 110 MB is the
Bun runtime and application, and the rest is Alpine, `libstdc++`, Git/OpenSSL
and the web assets. Remove `git`, `git-lfs`, `openssh-client` and `openssl` from
the `apk add` line if those integrations are not used. Background **Convert to
MP4** for legacy videos and backing-track audio extraction require `ffmpeg` /
`ffprobe`; both are bundled in the Alpine image on `PATH` (override with
`SM_FFMPEG_PATH` / `SM_FFPROBE_PATH` if needed). `yt-dlp` is intentionally not
bundled; Docker Compose can start the optional `sm-ytdlp` service image with
`docker compose --profile yt-dlp up -d --build` and the main image connects to
it via `SM_YTDLP_URL=http://sm-ytdlp:47991`.

The health check uses BusyBox `wget` against `/api/health`. It assumes
`SM_SSL_ENABLED=false`; if TLS is enabled in the container, change or disable
the health check.

A bind-mounted data directory must be writable by UID 10001. A new named volume
inherits the ownership from the image.

## Linux packages (deb/rpm)

Build the glibc binary:

```sh
bun build --compile --target=bun-linux-x64 \
  --outfile dist/service-maestro \
  packages/server/dist/index.js
```

The glibc binary has no native addon dependency. It can be installed under
`/usr/lib/service-maestro` with a systemd unit and the usual paths:

```ini
[Service]
User=service-maestro
Group=service-maestro
WorkingDirectory=/usr/lib/service-maestro
ExecStart=/usr/lib/service-maestro/service-maestro
EnvironmentFile=/etc/service-maestro/service-maestro.env
Environment=SM_CONTROL_DIST=/usr/lib/service-maestro/packages/control/dist
Environment=SM_DISPLAY_DIR=/usr/lib/service-maestro/packages/display
Environment=SM_DATA_DIR=/var/lib/service-maestro/data
Environment=SM_SONGS_DIR=/var/lib/service-maestro/library/songs
Environment=SM_BIBLE_DIR=/var/lib/service-maestro/library/bible
Environment=SM_IMAGES_DIR=/var/lib/service-maestro/library/images
Restart=on-failure
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/service-maestro
```

`nfpm` can build both `.deb` and `.rpm` from one configuration; the existing
`packaging/server` directory already contains the unit, environment file and
maintainer scripts that can be reused. The package must include:

- the executable
- `packages/control/dist`
- `packages/display`
- the systemd unit
- `/etc/service-maestro/service-maestro.env`
- `/var/lib/service-maestro/{data,library/songs,library/bible,library/images}`

Build one package per architecture (`amd64`, `arm64`). Bun cross-compiles the
binary, but the package metadata and architecture must match.

## Windows

Cross-compile from Linux:

```sh
bun build --compile --target=bun-windows-x64 \
  --outfile dist/service-maestro.exe \
  packages/server/dist/index.js

bun build --compile --target=bun-windows-arm64 \
  --outfile dist/service-maestro-arm64.exe \
  packages/server/dist/index.js
```

The `--windows-icon`, `--windows-title`, `--windows-publisher`,
`--windows-version`, `--windows-description` and `--windows-copyright` flags
only work when compiling **on Windows**. Cross-compiled binaries get the
default Bun metadata; build on a Windows runner if branded executable metadata
matters.

Package as a ZIP or an installer:

- Inno Setup, NSIS or WiX/MSI for an installer
- `install.ps1` / `uninstall.ps1` scripts for a portable ZIP
- NSSM or WinSW to run it as a Windows service

Recommended environment for a service install:

```text
SM_DATA_DIR=C:\ProgramData\Service Maestro\data
SM_IMAGES_DIR=C:\ProgramData\Service Maestro\library\images
SM_SONGS_DIR=C:\ProgramData\Service Maestro\library\songs
SM_BIBLE_DIR=C:\ProgramData\Service Maestro\library\bible
SM_CONTROL_DIST=C:\Program Files\Service Maestro\packages\control\dist
SM_DISPLAY_DIR=C:\Program Files\Service Maestro\packages\display
```

Sign the executable and installer with Authenticode. An OV/EV certificate
improves SmartScreen reputation; unsigned large executables are likely to
warn. `osslsigncode` can sign from Linux, but EV certificates normally require
a hardware token or cloud signing service.

## macOS

Cross-compile both architectures from Linux (or build on macOS for signing):

```sh
bun build --compile --target=bun-darwin-arm64 \
  --outfile dist/service-maestro-arm64 \
  packages/server/dist/index.js

bun build --compile --target=bun-darwin-x64 \
  --outfile dist/service-maestro-x64 \
  packages/server/dist/index.js
```

For a universal binary, run on macOS:

```sh
lipo -create dist/service-maestro-arm64 dist/service-maestro-x64 \
  -output dist/service-maestro
```

Package as a `.app` bundle, a `.pkg`, a `.dmg`, or a Homebrew cask. A background
server normally uses `LSUIElement`/`LSBackgroundOnly` and a
`~/Library/LaunchAgents` or `/Library/LaunchDaemons` property list.

Signing and notarization must happen on macOS (or with Apple's notary API):

```sh
codesign --force --options runtime --timestamp \
  --sign "Developer ID Application: Example (TEAMID)" \
  "Service Maestro.app"

xcrun notarytool submit "Service Maestro.pkg" \
  --apple-id ... --team-id ... --password ... --wait
xcrun stapler staple "Service Maestro.pkg"
```

Bun uses a JIT, so a hardened-runtime build may need the
`com.apple.security.cs.allow-jit` entitlement (and, depending on the Bun
version, `com.apple.security.cs.allow-unsigned-executable-memory`). Test the
signed build on a clean Mac before shipping.

## Native addons and SQLite

Bun's `--compile` does not embed `better-sqlite3`'s native addon. The addon
path is resolved from the build machine, so a cross-compiled binary fails on a
different machine. The server therefore imports `packages/server/src/sqlite.ts`:

- Node: `require("better-sqlite3")` as before
- Bun: `bun:sqlite` with a small `.pragma()` adapter

This keeps the Node build unchanged and makes Bun binaries portable across
Linux, Windows and macOS. Test any code that relies on BLOB values or
better-sqlite3-specific statement behaviour if those features are added later.

## CI matrix

A practical release matrix is:

| Runner | Targets |
| --- | --- |
| `ubuntu-latest` | `bun-linux-x64`, `bun-linux-arm64`, `bun-linux-x64-musl`, `bun-linux-arm64-musl` |
| `windows-latest` | `bun-windows-x64`, `bun-windows-arm64` (with Windows metadata, signing) |
| `macos-latest` | `bun-darwin-arm64`, `bun-darwin-x64` (lipo, sign, notarize) |

Build the control UI once (`npm run build -w @sm/control`) and stage the same
`packages/control/dist` and `packages/display` directories with each binary.
