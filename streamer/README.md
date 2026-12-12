# Service Maestro Streamer

Optional companion process for NDI, OBS Teleport and Chromecast/Google TV
output. It is completely separate from the main server: install and run it only
where streaming is needed.

## Build

```sh
cd streamer
go build -ldflags "-X main.version=$(node -p "require('../package.json').version")" \
  -o ../dist/streamer/service-maestro-streamer .
```

`make streamer` and the streamer container build set the version to the main
Service Maestro version automatically.

NDI support is compiled in only when the NDI SDK is available:

```sh
# Place the NDI SDK under streamer/ndi/include and streamer/ndi/lib
# (or adjust the cgo flags in ndi.go).
go build -tags ndi -o ../dist/streamer/service-maestro-streamer .
```

Without `-tags ndi` the streamer still runs and serves OBS Teleport. NDI status
shows unavailable.

Requirements:

- Chromium or Chrome on `PATH` (override with `SM_CHROMIUM=/path/to/chromium`)
- NDI runtime/SDK only for the `ndi` build
- `ffmpeg` and `pulseaudio`/`pactl` for Chromecast audio (included in the
  container image)
- The main Service Maestro server for output settings and display pages

## Run

```sh
SM_STREAMER_TOKEN=... ./dist/streamer/service-maestro-streamer
```

Defaults to `127.0.0.1:47990`. Environment:

| Variable | Default | Purpose |
| --- | --- | --- |
| `SM_STREAMER_ADDR` | `127.0.0.1:47990` | Local API address |
| `SM_STREAMER_TOKEN` | unset | Shared token expected in `x-streamer-token` |
| `SM_CHROMIUM` | `chromium` | Chromium executable |
| `SM_STREAMER_ADVERTISE_URL` | auto | LAN base URL a Chromecast uses to fetch the live stream |

The main server pushes enabled outputs to the streamer after output changes and
every 30 seconds, using:

- `SM_STREAMER_URL` (default `http://127.0.0.1:47990`)
- `SM_STREAMER_TOKEN`
- `SM_STREAMER_DISPLAY_URL` (default `http://127.0.0.1:<display port>`)
- `SM_STREAMER_DISPLAY_TOKEN` (defaults to the normal output token)

## Behaviour

- The supervisor stays running even with no streams enabled.
- Capture workers start only when NDI is enabled or a Teleport receiver is
  connected.
- When NDI is off and no Teleport receiver is connected, the Chromium worker is
  stopped, releasing CPU and memory.
- Teleport uses TCP and JPEG packets; connect with OBS Teleport's **Manual IP**
  as `host:port`.
- Chromecast casting is started on demand from Outputs → Streaming. It captures
  the output with a dedicated Chromium instance, encodes H.264/AAC as
  fragmented MP4 and serves it as an endless live stream to the default Cast
  media receiver. Discovery uses mDNS; a direct address bypasses discovery.
- Casting needs the streamer to be reachable by the TV. Use host networking or
  set `SM_STREAMER_ADVERTISE_URL` to the LAN URL.

## OBS Teleport

Enable Teleport on an output in Service Maestro, set a TCP port, then in OBS add
a Teleport source and enter the streamer host and port in **Manual IP**.
