# Vision Mixer Bridge

`clients/visionmixerbridge` is a small static Go binary that runs on the computer connected to a
vision mixer. It exposes a WebSocket API for Service Maestro and sends MIDI control messages. The
first supported model is the Roland V-1HD; new mixer models can be added behind the same WebSocket
API.

The mixer and Service Maestro server do not need to be on the same network.

## Supported models

```text
v1hd  Roland V-1HD standard MIDI mode
```

Use `-model v1hd` and `-list-models` to list models. Future mixers should implement the same Go
`Model` interface and register a new model name.

## V-1HD controls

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

Requires Go 1.25 or newer (for the Linux D-Bus system tray).

```sh
make visionmixerbridge
```

Artifacts are written to `dist/visionmixerbridge/` for Linux amd64/arm64, Windows amd64 and macOS
arm64/amd64. Builds use `CGO_ENABLED=0` and are single static binaries.

## Run

Linux with a class-compliant USB MIDI device:

```sh
./visionmixerbridge-linux-amd64 -listen 0.0.0.0:9123 -model v1hd -midi auto -token 'shared-secret'
```

`-midi auto` chooses the first `/dev/snd/midiC*D*`. Use `-list` to print available raw MIDI
devices, or specify one:

```sh
./visionmixerbridge -model v1hd -midi /dev/snd/midiC1D0 -token 'shared-secret'
```

Serial MIDI adapter:

```sh
./visionmixerbridge -model v1hd -midi serial:/dev/ttyUSB0 -baud 31250 -token 'shared-secret'
```

TCP MIDI relay:

```sh
./visionmixerbridge -model v1hd -midi tcp://127.0.0.1:7000 -token 'shared-secret'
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


## Linux desktop tray

On Linux the bridge starts a StatusNotifierItem system tray icon by default. It works on Wayland
and X11 desktops that provide a StatusNotifier host, including KDE, GNOME with an AppIndicator
extension, XFCE, Cinnamon and similar desktops.

The tray menu shows:

- active model and MIDI connection
- connected devices, with the current device checked
- discovered ALSA and serial MIDI devices, with **Rescan devices**
- a **Connect** action for each discovered device
- connected WebSocket control clients
- health endpoint
- **Update firmware…**, which opens a native file picker when one is available and otherwise opens
  the firmware upload page
- **Quit Vision Mixer Bridge**

Use `-tray=false` for headless/server use.

Desktop files are included in `packaging/visionmixerbridge/`:

- `visionmixerbridge.desktop` — application launcher
- `visionmixerbridge-autostart.desktop` — login autostart entry
- `visionmixerbridge.svg` — application icon

`make visionmixerbridge` copies them beside the binaries in `dist/visionmixerbridge/`.

Install for the current user:

```sh
install -Dm755 dist/visionmixerbridge/visionmixerbridge-linux-amd64 ~/.local/bin/visionmixerbridge
install -Dm644 packaging/visionmixerbridge/visionmixerbridge.desktop ~/.local/share/applications/visionmixerbridge.desktop
install -Dm644 packaging/visionmixerbridge/visionmixerbridge-autostart.desktop ~/.config/autostart/visionmixerbridge.desktop
install -Dm644 packaging/visionmixerbridge/visionmixerbridge.svg ~/.local/share/icons/hicolor/scalable/apps/visionmixerbridge.svg
```

Update the desktop `Exec` path if the binary is not on `PATH`.

## Firmware update over SysEx

The bridge can send firmware images as MIDI System Exclusive messages. Select **Update firmware…**
from the tray menu to choose a file, or open:

```text
http://client-computer:9123/firmware?token=shared-secret
```

The page prompts for a firmware file and shows upload and send progress. The token is required when
`-token` is configured.

Supported firmware files:

- `.syx` — one or more complete `F0 … F7` SysEx messages
- `.mid` / `.midi` — SysEx events from a Standard MIDI File
- other files — accepted when the file already starts with a complete SysEx message

Raw vendor `.bin` files are only accepted when the selected mixer model provides a firmware
formatter. For example, the Roland V-1HD `.bin` update is normally installed with Roland V-1HD RCS
and does not contain the SysEx framing needed for this generic sender. A model implementation can
add that framing by implementing the `FirmwareFormatter` interface.

Messages are sent in order with a short gap, and the bridge rejects mixer commands and MIDI device
changes while an update is running. Progress is available from the firmware page, the tray menu and
the `/firmware/status` endpoint.

Headless update from the command line:

```sh
./visionmixerbridge -model v1hd -midi auto -firmware update.syx
```

The command sends the file and exits. Do not power off the mixer while messages are being sent.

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

Enable **AV Bridge** under Settings → External adapters, then set the bridge WebSocket URL and
token under Settings → AV Bridge. The Live page then shows:

- Bank A and Bank B input buttons
- Transformer A/B buttons
- Transformer slider
- Output fade slider

The AV Bridge adapter supports Off, Local and Shared modes. The bridge URL follows shared settings
in Shared mode; the token remains local. Select the mixer model with the bridge `-model` flag; the
first supported model is `v1hd`.
