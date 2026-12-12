# Service Maestro package bundle

This GHCR image contains the installable Service Maestro packages:

- `service-maestro-cli_<version>_all.deb`
- `service-maestro-server_<version>_amd64.deb`
- `service-maestro-server-<version>-1.x86_64.rpm`
- `service-maestro-server-<version>-1.src.rpm`
- `av-ws-bridge_<version>_amd64.deb`
- `av-ws-bridge_<version>_arm64.deb`
- `av-ws-bridge-<version>-1.x86_64.rpm`
- `AV-WS-Bridge-<version>-windows-amd64.zip`
- `AV-WS-Bridge-<version>-macos-arm64.zip`
- `AV-WS-Bridge-<version>-macos-amd64.zip`
- Windows and macOS desktop ZIPs
- the raw `service-maestro-streamer` binary
- Linux AppImages for the desktop, server, CLI, AV-WS-Bridge and streamer
- `SHA256SUMS`

Pull and extract the bundle:

```sh
docker pull ghcr.io/phedders/servicemaestro-packages:0.10.6
id=$(docker create ghcr.io/phedders/servicemaestro-packages:0.10.6)
docker cp "$id:/packages" .
docker rm "$id"
```

Or use any OCI-compatible tool, for example:

```sh
skopeo copy docker://ghcr.io/phedders/servicemaestro-packages:0.10.6 dir:sm-packages
```

Replace `0.10.6` with the desired release tag. `latest` is also published.
