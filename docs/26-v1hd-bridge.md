# Roland V-1HD bridge

`clients/v1hd-bridge` is a small static Go binary that runs on the computer connected to a Roland
V-1HD. It exposes a WebSocket API for Service Maestro and sends the V-1HD MIDI control messages.

The mixer and Service Maestro server do not need to be on the same network.

## Controls

The bridge maps the V-1HD Standard Mode MIDI implementation:

| Control | MIDI |
| --- | --- |
| Bank A inputs 1–4 | Bank select MSB 0, LSB 0, Program Change 0–3 |
| Bank B inputs 1–4 | Bank select MSB 1, LSB 0, Program Change 0–3 |
| Transformer A | CC20, 127 on / 0 off |
| Transformer B | CC21, 127 on / 0 off |
| Transformer slider / A-B fader | CC17, 0–127 |
| Output fade | CC25, 0–127 |

Set the V-1HD MIDI receive source and channel in its menu to match the bridge. The default bridge
channel is 1.

## Build

Requires Go 1.23 or newer.

```sh
make v1hd-bridge
```

Artifacts are written to `dist/v1hd-bridge/` for Linux amd64/arm64, Windows amd64 and macOS
arm64/amd64. Builds use `CGO_ENABLED=0` and are single static binaries.

## Run

Linux with a class-compliant USB MIDI device:

```sh
./v1hd-bridge-linux-amd64 -listen 0.0.0.0:9123 -midi auto -token 'shared-secret'
```

`-midi auto` chooses the first `/dev/snd/midiC*D*`. Use `-list` to print available raw MIDI
devices, or specify one:

```sh
./v1hd-bridge -midi /dev/snd/midiC1D0 -token 'shared-secret'
```

Serial MIDI adapter:

```sh
./v1hd-bridge -midi serial:/dev/ttyUSB0 -baud 31250 -token 'shared-secret'
```

TCP MIDI relay:

```sh
./v1hd-bridge -midi tcp://127.0.0.1:7000 -token 'shared-secret'
```

Windows and macOS builds support `serial:` and `tcp://` transports. Linux also supports direct
ALSA raw MIDI devices.

WebSocket endpoint:

```text
ws://client-computer:9123/ws?token=shared-secret
```

Health endpoint:

```text
http://client-computer:9123/health
```

## WebSocket commands

Commands are JSON messages:

```json
{"type":"command","id":"1","command":"input","bank":"A","input":2}
{"type":"command","id":"2","command":"transformer","bank":"B","active":true}
{"type":"command","id":"3","command":"fader","value":64}
{"type":"command","id":"4","command":"outputFade","value":0}
```

The bridge returns:

```json
{"type":"ack","id":"1"}
```

and broadcasts mixer state:

```json
{"type":"state","state":{"inputA":2,"inputB":1,"transformerA":false,"transformerB":true,"fader":64,"outputFade":0}}
```

State is also updated from MIDI received from the mixer, so front-panel changes are reflected in
Service Maestro.

## Service Maestro configuration

Enable **V-1HD** under Settings → External adapters, then set the bridge WebSocket URL and token
under Settings → Roland V-1HD. The Live page then shows:

- Bank A and Bank B input buttons
- Transformer A/B buttons
- Transformer slider
- Output fade slider

The V-1HD adapter supports Off, Local and Shared modes. The bridge URL follows shared settings in
Shared mode; the token remains local.
