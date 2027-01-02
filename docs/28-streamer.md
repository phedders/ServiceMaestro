# Service Maestro Streamer

The streamer is an **optional companion process** that captures a display output
in headless Chromium and publishes it over NDI and/or OBS Teleport. It is not
part of the main server package; install it only where streaming is needed.

## Why a separate process

- Chromium capture, NDI and Teleport are heavy/native dependencies.
- A capture or NDI failure cannot take down the control/live server.
- The main server can be installed without Chromium, the NDI SDK or Teleport.
- The streamer can be updated, restarted or disabled independently.

## Build

```sh
make streamer
# dist/streamer/service-maestro-streamer
```

NDI requires the NDI SDK and a cgo build:

```sh
# Put the SDK headers in streamer/ndi/include and libndi in streamer/ndi/lib,
# or adjust the cgo flags in streamer/ndi.go.
cd streamer
go build -tags ndi -o ../dist/streamer/service-maestro-streamer .
```

Without `-tags ndi` the streamer still builds and serves Teleport. NDI shows as
unavailable.

A Teleport-capable container image can be built separately:

```sh
make streamer-image
# ghcr.io/phedders/servicemaestro:<version>-streamer
```

Requirements:

- Chromium/Chrome on `PATH`, or `SM_CHROMIUM=/path/to/chromium`. The streamer's
  capture browser launches with `--autoplay-policy=no-user-gesture-required` so
  backing-track and video audio can start without a user gesture.
- NDI runtime/SDK only for the `-tags ndi` build
- Main Service Maestro server for output settings and display pages
- `ffmpeg` and `pulseaudio`/`pactl` for Chromecast audio (the container image
  includes both)

## Run

```sh
SM_STREAMER_TOKEN=... ./dist/streamer/service-maestro-streamer
```

Default address: `127.0.0.1:47990`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SM_STREAMER_ADDR` | `127.0.0.1:47990` | Local API bind address |
| `SM_STREAMER_TOKEN` | unset | Shared token required in `x-streamer-token` |
| `SM_CHROMIUM` | `chromium` | Chromium executable |
| `SM_STREAMER_ADVERTISE_URL` | auto | LAN base URL the Chromecast uses to fetch the live stream |

The main server pushes enabled outputs after every output change and every 30
seconds. Configure it with:

| Variable | Default | Purpose |
| --- | --- | --- |
| `SM_STREAMER_URL` | `http://127.0.0.1:47990` | Streamer API |
| `SM_STREAMER_TOKEN` | unset | Shared token |
| `SM_STREAMER_DISPLAY_URL` | `http://127.0.0.1:<display port>` | Display server base |
| `SM_STREAMER_DISPLAY_TOKEN` | normal output token | Display token |

If the streamer is not running, the main server and the Outputs page continue to
work; streaming status simply shows unavailable.

## Per-output settings

Outputs → Streaming:

- **NDI**
  - on/off
  - source name override
  - one or more resolutions (one NDI source per resolution)
  - BGRA or UYVY
  - unicast/multicast and UDP/TCP hints
  - optional multicast address
- **OBS Teleport**
  - on/off
  - TCP port
  - JPEG quality
  - capture resolution

NDI media transport is ultimately negotiated by the NDI runtime and receiver.
The transport/protocol values are stored and passed as hints; the streamer uses
the installed NDI runtime's effective path.

## Chromecast / Google TV

Each output can be pushed to a Chromecast or Google TV from **Outputs →
Streaming → Chromecast / Google TV**.

- **Discover devices** browses mDNS for `_googlecast._tcp`.
- **Device address** accepts a direct IP or hostname (`192.168.1.50`,
  `chromecast.local`, or `host:port`) when mDNS is blocked by the network.
- **Cast audio** captures the output's video-item audio. It requires `ffmpeg`
  and PulseAudio or PipeWire (`pactl`) on the streamer host.
- **Stop** ends one device; **Stop all** ends every active cast for that output.

The streamer starts a dedicated headless Chromium capture for the cast, encodes
H.264/AAC into fragmented MP4, and serves it to the default Cast media receiver
as an endless live stream. Receivers join at the next keyframe, so playback
starts near live instead of waiting for an HLS window. This is substantially
lower latency than HLS, typically around one second on a healthy network; the
receiver's own buffer and the LAN/Wi-Fi are the remaining delay.

Requirements and limits:

- The streamer must be reachable by the Chromecast. In Docker it already uses
  host networking and binds `0.0.0.0:47990`. For a host install, set
  `SM_STREAMER_ADDR=0.0.0.0:47990` or set `SM_STREAMER_ADVERTISE_URL` to the
  LAN URL the TV can reach. Casting is refused if the streamer is only listening
  on loopback without an advertise URL.
- The output's own **Videos → Play video audio** switch still controls whether
  video items are audible. Casting audio does not override a muted output.
- Each cast session runs its own encoder and audio sink. Casting to several TVs
  at once uses more CPU; use a lower resolution/frame rate if the host is busy.
- The stream URL is unguessable and only live while the cast is active, but it
  is plain HTTP on the LAN (stock Cast receivers cannot present a bearer token).

## Capture and suspend

- The supervisor and local API stay running.
- A Chromium capture worker starts only when NDI is enabled or a Teleport
  receiver connects.
- Teleport listens on its TCP port even while idle; the first receiver wakes the
  capture worker.
- When NDI is off and no Teleport receiver is connected, Chromium is stopped,
  releasing CPU and memory.
- Multiple NDI resolutions use one capture worker each.

## OBS Teleport

1. Enable Teleport on the output and choose a TCP port.
2. In OBS add a **Teleport** source.
3. Enter `streamer-host:port` in **Manual IP**.

Teleport carries JPEG video packets over TCP. Audio is not sent.

## Docker Compose

`compose.yaml` includes an optional `sm-streamer` service using
`Dockerfile.streamer`.

It runs with **host networking**:

- NDI discovery and multicast need the host network; Docker bridge networking
  breaks mDNS discovery.
- OBS Teleport TCP ports chosen per output are exposed directly on the host, so
  no fixed port range is mapped.
- The streamer API listens on host port `47990`. Keep `SM_STREAMER_TOKEN` set
  because the API is reachable from the host/LAN; the main container reaches it
  through `host.docker.internal`.

The main server needs these settings (already in `compose.yaml`):

```yaml
SM_STREAMER_URL: http://host.docker.internal:47990
SM_STREAMER_TOKEN: ${SM_STREAMER_TOKEN:-change-me-streamer}
SM_STREAMER_DISPLAY_URL: http://127.0.0.1:6112
```

For Chromecast, the streamer advertises its LAN address automatically. Set
`SM_STREAMER_ADVERTISE_URL=http://streamer-host:47990` if the host has several
interfaces or sits behind a proxy.

`SM_STREAMER_DISPLAY_URL` is the host-published display port. Change it if the
display port is mapped somewhere other than `6112`.

If host networking is unavailable, run the streamer on the bridge instead and
publish `47990` plus every Teleport port configured in Outputs. NDI discovery
will then generally require manual source configuration and may not work across
the bridge.

NDI is only available when the streamer image is built with the NDI SDK; the
default `Dockerfile.streamer` build provides Teleport.

## Logs and connection direction

The streamer logs to **stdout/stderr**; it does not write a log file.

```sh
docker compose logs -f sm-streamer
# or, for a binary:
./service-maestro-streamer
```

The main container keeps a lightweight connection state in its own logs:

```sh
docker compose logs -f service-maestro | grep streamer
```

Connection direction:

1. **Service Maestro → streamer** — the server pushes output settings with
   `PUT /v1/config`, and polls `GET /v1/status`. If this fails, the streamer logs
   no config and the Outputs page shows “Streamer not connected”.
2. **Streamer → Service Maestro display** — Chromium loads
   `/display/<output>` from `SM_STREAMER_DISPLAY_URL`.
3. **OBS Teleport → streamer** — OBS connects to the Teleport TCP port configured
   on the output.
4. **NDI receiver → streamer** — NDI discovery and media connections are handled
   by the NDI runtime.

Useful checks:

```sh
curl -H "x-streamer-token: $SM_STREAMER_TOKEN" http://127.0.0.1:47990/v1/status
```

- `ndi:false` means the binary was built without `-tags ndi`/the NDI SDK.
- Teleport capture workers start only after an OBS Teleport receiver connects.
- A worker with `state:error` and an NDI message means NDI was enabled in the
  output but the running streamer has no NDI support.

### Building the image with NDI

The NDI SDK is not redistributable by default and is not included in the
standard streamer image. Obtain the Linux NDI SDK from ndi.video (accept its
licence), then place it in the ignored `streamer/ndi` directory:

```text
streamer/ndi/
  include/Processing.NDI.Lib.h
  lib/x86_64-linux-gnu/libndi.so
  lib/x86_64-linux-gnu/libndi.so.6
```

or with the libraries directly in `streamer/ndi/lib/`.

Build with NDI enabled:

```sh
SM_NDI=1 docker compose build sm-streamer
docker compose up -d sm-streamer
```

or without Compose:

```sh
docker build --build-arg NDI=1 -f Dockerfile.streamer -t service-maestro-streamer:ndi .
```

The build fails clearly if `NDI=1` is set but the SDK header is missing. The
runtime image copies `libndi.so*` to `/usr/local/lib`. Check the NDI SDK licence
before redistributing an image containing its runtime; if redistribution is not
permitted, leave the image NDI-free and mount the library at runtime instead.

`GET /v1/status` reports `"ndi": true` once the NDI-enabled streamer is running.

### Using an SDK already installed in `/usr/local`

For a **local binary build**, the compiler and linker search `/usr/local/include`
and `/usr/local/lib` by default, so an SDK installed there can be used directly:

```sh
make streamer-ndi
```

This needs the development header `Processing.NDI.Lib.h` as well as the runtime
library. If they are somewhere else, point cgo at them:

```sh
CGO_CFLAGS="-I/path/to/include" CGO_LDFLAGS="-L/path/to/lib" make streamer-ndi
```

A **Docker build cannot read the host's `/usr/local/lib` directly**. The build
context is isolated. Stage the SDK into `streamer/ndi` first:

```sh
mkdir -p streamer/ndi/include streamer/ndi/lib
cp /path/to/NDI/include/Processing.NDI.Lib.h streamer/ndi/include/
cp -a /usr/local/lib/libndi.so* streamer/ndi/lib/
SM_NDI=1 docker compose build sm-streamer
```

The standard Dockerfile copies the NDI runtime into the resulting image. If the
NDI licence does not allow redistributing it, use the local binary/AppImage on
the host instead, or mount the host NDI runtime into the container at runtime.
