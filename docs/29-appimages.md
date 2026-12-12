# AppImages

AppImage builds are available for every runnable component:

| Component | Output |
| --- | --- |
| Desktop app | `ServiceMaestro-<version>-x86_64.AppImage` |
| Server | `service-maestro-server-<version>-x86_64.AppImage` |
| CLI | `service-maestro-cli-<version>-x86_64.AppImage` |
| AV-WS-Bridge | `AV-WS-Bridge-<version>-x86_64.AppImage` |
| Streamer | `service-maestro-streamer-<version>-x86_64.AppImage` |

## Build

```sh
make appimages
```

This builds the required Debian/desktop packages first, then creates
`dist/appimage/*.AppImage`. To build one component from existing packages:

```sh
python3 packaging/appimage/build.py --component cli
python3 packaging/appimage/build.py --component desktop
python3 packaging/appimage/build.py --component server
python3 packaging/appimage/build.py --component av-ws-bridge
python3 packaging/appimage/build.py --component streamer
```

`appimagetool` is downloaded once into `dist/cache/`. Set `APPIMAGETOOL` to use
an existing copy. The builds currently target Linux x86_64.

## Component notes

- **Desktop** uses the Linux desktop tarball and its bundled Node runtime.
- **Server** uses the normal server Debian package payload and a bundled Node
  runtime. Its AppRun sets `SM_DATA_DIR` to
  `${XDG_DATA_HOME:-$HOME/.local/share}/service-maestro` unless already set.
- **CLI** is the normal `sm` Python CLI; it expects `python3` on the host.
- **AV-WS-Bridge** is the standalone Go binary with its desktop/icon assets.
- **Streamer** is the standalone Go streamer. It expects Chromium on the host
  (`SM_CHROMIUM` can override), and NDI additionally requires a streamer built
  with `-tags ndi` and the NDI runtime.

AppImages run through FUSE when available. On systems without FUSE, use
`--appimage-extract-and-run`.
