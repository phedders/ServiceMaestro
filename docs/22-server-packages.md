# Native Linux server packages

Service Maestro can be installed as a native Debian or RPM package instead of a
container. The packages bundle the official Node.js Linux runtime, the compiled
application and a systemd service. No system Node.js installation is required.

## Build

```sh
make server-packages
```

Outputs:

```text
dist/server/service-maestro-server_<version>_amd64.deb
dist/server/service-maestro-server-<version>-1.x86_64.rpm
dist/server/service-maestro-server-<version>-1.src.rpm
```

Individual formats:

```sh
make server-deb
make server-rpm
```

The build requires Node.js 24, Python 3.8+, `dpkg-deb` and `rpmbuild`. It reuses
the bundled Node.js runtime and `better-sqlite3` prebuilt binaries.

## Install from Debian/Ubuntu

```sh
sudo apt install ./dist/server/service-maestro-server_0.12.9_amd64.deb
```

## Install from RPM

On Fedora/RHEL-compatible systems:

```sh
sudo dnf install ./dist/server/service-maestro-server-0.12.9-1.x86_64.rpm
```

Or:

```sh
sudo rpm -Uvh ./dist/server/service-maestro-server-0.12.9-1.x86_64.rpm
```

## First start

The package creates the service user, data directories and first-run secrets,
then enables and starts `service-maestro.service`.

```sh
systemctl status service-maestro
journalctl -u service-maestro -f
```

The initial administrator password is generated at:

```text
/etc/service-maestro/admin-password
```

The output token is generated at:

```text
/etc/service-maestro/output-token
```

Log in as `admin` at `https://<server>:8080` and change the password in the web UI.
The generated password is only used when the admin account is first created.

Remove or protect the initial credentials file after saving the password if you
do not want it to remain on disk.

### Recover a user password

If the web UI is unavailable or the only administrator has lost their password,
run the repository recovery script on the server host. It writes the same scrypt
hash format as the application and prompts for the new password twice:

```sh
cd /path/to/ServiceMaestro
sudo systemctl stop service-maestro
sudo SM_DATA_DIR=/var/lib/service-maestro ./tools/sm-reset-password --username admin
sudo systemctl start service-maestro
```

For a Docker/Compose install, stop the container, run the script against the
mounted data directory, then start it again:

```sh
docker compose stop service-maestro
./tools/sm-reset-password --db ./data/app.sqlite --username admin
docker compose up -d service-maestro
```

List users without changing anything:

```sh
./tools/sm-reset-password --db ./data/app.sqlite --list
```

The script uses only Python 3 and its standard library. It refuses passwords
shorter than 8 characters and does not accept the password as a command-line
argument, so it is not left in shell history or the process list.

## Configuration

Environment:

```text
/etc/service-maestro/service-maestro.env
```

YAML configuration:

```text
/etc/service-maestro/config.yaml
```

Data, SSL files, uploads and media:

```text
/var/lib/service-maestro
```

Default listeners:

- Control UI and API: HTTPS port `8080`
- Read-only display listener: HTTP port `8081`, path `/display/`
- Optional musicians-only listener: configured in **Settings → Musicians listener** (default enabled on port `8082` over HTTPS; `/` redirects to `/musicians`; HTTP or a different port can be selected)

After editing the environment file:

```sh
sudo systemctl restart service-maestro
```

The server generates a local self-signed HTTPS certificate on first start. Install
a trusted certificate and set `SM_SSL_CERT_FILE` / `SM_SSL_KEY_FILE` for production
use.

The package depends on `git` and `openssl`; Git-backed song/set-list sync is enabled
by default. Install `git-lfs` if you use LFS in the Bibles repository. Install
`ffmpeg` (including `ffprobe`) to enable background **Convert to MP4** for legacy
video formats; it is not required for normal playback.

## Upgrade

Install the newer `.deb` or `.rpm` normally. The package preserves:

- `/var/lib/service-maestro`
- `/etc/service-maestro/service-maestro.env` and `config.yaml` (config files are
  treated as conffiles/noreplace)
- generated admin password and output token

The service is restarted by the package scripts.

## Remove and purge

Debian/Ubuntu:

```sh
sudo apt remove service-maestro-server   # keeps configuration and data
sudo apt purge service-maestro-server    # also removes configuration and data
```

RPM:

```sh
sudo dnf remove service-maestro-server   # package files; data directories remain
```

RPM removal does not run a data purge. Delete `/var/lib/service-maestro` manually
for a complete reset.

## Build and inspect the source RPM

The source RPM contains the packaged runtime, application payload, systemd unit
and spec file:

```sh
rpm -qip dist/server/service-maestro-server-0.12.9-1.src.rpm
rpmbuild --rebuild dist/server/service-maestro-server-0.12.9-1.src.rpm
```

## Hosted APT and DNF repositories

The [Service Maestro Packages](https://github.com/phedders/ServiceMaestro-Packages)
repository publishes the latest server and CLI packages through GitHub Pages:

- APT: <https://phedders.github.io/ServiceMaestro-Packages/apt/>
- DNF: <https://phedders.github.io/ServiceMaestro-Packages/rpm/>
- Index: <https://phedders.github.io/ServiceMaestro-Packages/>

Debian/Ubuntu:

```sh
echo "deb [trusted=yes] https://phedders.github.io/ServiceMaestro-Packages/apt ./" | sudo tee /etc/apt/sources.list.d/service-maestro.list
sudo apt update
sudo apt install service-maestro-server service-maestro-cli
```

Fedora/RHEL/Rocky:

```sh
sudo tee /etc/yum.repos.d/service-maestro.repo <<'EOF'
[service-maestro]
name=Service Maestro
baseurl=https://phedders.github.io/ServiceMaestro-Packages/rpm/
enabled=1
gpgcheck=0
EOF
sudo dnf install service-maestro-server
```

The packages are currently unsigned, so APT uses `[trusted=yes]` and DNF uses
`gpgcheck=0`. The site also exposes `SHA256SUMS` and direct package links.

The `Publish package repositories` workflow in this repository refreshes the
`gh-pages` branch after a successful `Release packages` run. It can also be
started manually:

```sh
gh workflow run packages-pages.yml --repo phedders/ServiceMaestro
```


## Streamer image and NDI

Build the optional streamer image:

```sh
make streamer-image
```

The default image provides OBS Teleport only. For NDI, place the Linux NDI SDK
under `streamer/ndi/` (accept its licence first):

```text
streamer/ndi/include/Processing.NDI.Lib.h
streamer/ndi/lib/x86_64-linux-gnu/libndi.so*
```

Then build with `NDI=1`:

```sh
SM_NDI=1 docker compose build sm-streamer
```

or directly:

```sh
docker build --build-arg NDI=1 -f Dockerfile.streamer -t service-maestro-streamer:ndi .
```

The runtime image copies `libndi.so*` into `/usr/local/lib`. `GET /v1/status`
reports `"ndi": true` when NDI is built in. See
[the streamer guide](28-streamer.md) for SDK layout, licensing and troubleshooting.

## Publish everything to GHCR

`make publish-all` builds the app, Bun and streamer container images, CLI `.deb`, server `.deb`/`.rpm`/
`.src.rpm`, AV-WS-Bridge `.deb`/`.rpm`/ZIP packages, desktop ZIPs and AppImages. It then pushes:

- the app image to `ghcr.io/phedders/servicemaestro:<version>` and `:latest`
- the Bun/Alpine image to `ghcr.io/phedders/servicemaestro:<version>-bun` and `:latest-bun`
- the streamer image to `ghcr.io/phedders/servicemaestro:<version>-streamer` and `:latest-streamer`
- the optional yt-dlp service image to `ghcr.io/phedders/servicemaestro:<version>-ytdlp` and `:latest-ytdlp`
- AppImages for the desktop, server, CLI, AV-WS-Bridge and streamer components
- a package bundle image to `ghcr.io/phedders/servicemaestro-packages:<version>`
  and `:latest`

Pushing a `v*` tag also runs the GitHub **Release packages** workflow, which builds and attaches the
packages to the GitHub release and builds and pushes all of the container images above.

```sh
export GHCR_TOKEN=...
make publish-all
```

The package bundle is a scratch OCI image containing all installable files and a
`SHA256SUMS` file. Retrieve it with:

```sh
docker pull ghcr.io/phedders/servicemaestro-packages:0.12.9
id=$(docker create ghcr.io/phedders/servicemaestro-packages:0.12.9)
docker cp "$id:/packages" .
docker rm "$id"
```

Or use OCI tooling such as `skopeo`:

```sh
skopeo copy docker://ghcr.io/phedders/servicemaestro-packages:0.12.9 dir:sm-packages
```


## CI release workflow

`.github/workflows/desktop.yml` runs on `v*` tags and manual dispatch. It builds
the desktop ZIPs, CLI Debian package, server Debian/RPM/source RPM packages and
AV-WS-Bridge Debian, RPM and portable ZIP packages, uploads them as workflow
artifacts and attaches them to the GitHub release for the tag.

The `images` job publishes the app, Bun, streamer, yt-dlp and package-bundle images to
GHCR. It logs in with the repository secret `GHCR_TOKEN` if one is configured,
otherwise with the workflow `GITHUB_TOKEN`. For the built-in token to overwrite
packages that were originally pushed manually, the package must allow this
repository write access under **Package settings → Manage Actions access**.
Alternatively, add a repository secret named `GHCR_TOKEN` with a classic PAT
that has `write:packages` (and `repo`/`read:packages`) access.
