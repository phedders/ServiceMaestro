# AV-WS-Bridge

`clients/av-ws-bridge` is a small static Go binary that runs on the computer connected to AV
hardware. It exposes a WebSocket API for Service Maestro and sends MIDI control messages. The
current models are the Roland V-1HD vision mixer, Behringer X32/M32 audio desk and a generic MIDI
controller (for example the M-VAVE Chocolate foot controller); new devices can be added behind the
same WebSocket API. One bridge process can connect several devices at the same
time, each with its own MIDI transport and WebSocket endpoint.

The hardware and Service Maestro server do not need to be on the same network.

## Supported models

```text
v1hd    Roland V-1HD standard MIDI mode
x32     Behringer X32 / M32 audio desk
generic Generic MIDI controller; forwards all MIDI events
```

Use `-model v1hd` or `-model x32` for a single device and `-list-models` to list models. Future
devices should implement the same Go `Model` interface and register a new model name.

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

## Generic MIDI controller

The `generic` model is input-only and forwards every complete MIDI message to connected WebSocket
clients as a `midi` message. It does not change mixer state. Use it for the M-VAVE Chocolate or any
other controller whose events should be discovered and mapped.

```sh
./av-ws-bridge -device 'id=generic,model=generic,midi=/dev/snd/midiC3D0'
```

`chocolate` remains accepted as an alias for existing configs. New configurations should use
`generic`.

The M-VAVE Chocolate can be used over its USB-C MIDI interface, its MIDI TRS output, or any
Bluetooth MIDI bridge that exposes a MIDI transport to the computer (for example a serial or TCP
MIDI relay). Use the transport name that the operating system or relay exposes.

### Debugging MIDI traffic

Add `-debug` to log raw MIDI bytes, parsed events, WebSocket commands and event broadcasts:

```sh
./av-ws-bridge -debug -model generic -midi '/dev/snd/by-id/...'
```

Example output:

```text
debug[default] RX 90 24 7F 80 24 00
debug[default] event noteOn ch=1 number=36 value=127 raw=[ 90  24  7F]
debug[default] event noteOff ch=1 number=36 value=0 raw=[ 80  24  0]
debug[default] broadcast MIDI events: 2
```

If no `RX` lines appear, the pedal is not sending MIDI to the opened transport or another process
has the device open. If raw bytes appear but no events, include the raw lines when reporting the
problem.

Some Chocolate modes intentionally send no MIDI, including the Keyboard A/B modes. Select Program
Change or the advanced custom mode, and configure note or 127/0 control-change press/release
messages when using chords.

Events include `noteOn`, `noteOff`, `controlChange`, `programChange`, `pitchBend`, `channelPressure`,
`polyAftertouch`, `sysex` and MIDI clock/transport messages. Each event carries `channel`, `number`,
`value`, `status`, `data` and `raw` fields.

### Chords

Overlapping button presses are also emitted as a `chord` event. A chord starts with the first button
press and collects every additional button pressed before that first button is released. The chord
is emitted when the first button is released and keeps the press order:

```json
{
  "type": "chord",
  "chord": ["note:1:36", "note:1:38"],
  "chordName": "Note 36 (ch 1) + Note 38 (ch 1)"
}
```

Note events use velocity 0 for release. Control-change buttons use value 127 for press and 0 for
release; other CC values are treated as continuous controls and do not form chords. Configure the
controller to send note or 127/0 control-change press/release messages when using chords. Original
press and release events are still forwarded, so single-button and chord mappings can coexist.

## X32 controls

The bridge uses the X32 MIDI implementation. MIDI channel 1 carries faders, channel 2 carries
mutes and channel 3 carries pans. Fader value 95 is approximately 0 dB.

| Target | Fader / mute / pan CC |
| --- | --- |
| Channels 1–32 | 0–31 |
| Aux 1–8 | 32–39 |
| FX returns 1–8 | 40–47 |
| Buses 1–16 | 48–63 |
| Matrices 1–6 | 64–69 |
| Main LR | 70 |
| Main C | 71 |
| DCA 1–8 | 72–79 |

Enable MIDI receive and send on the X32 in **Setup → Config**. The bridge monitors incoming MIDI,
so front-panel changes update Service Maestro. Mutes and pans are monitored as well as faders.

## Build

Requires Go 1.25 or newer (for the Linux D-Bus system tray).

```sh
make av-ws-bridge
```

Artifacts are written to `dist/av-ws-bridge/` for Linux amd64/arm64, Windows amd64 and macOS
arm64/amd64. Builds use `CGO_ENABLED=0` and are single static binaries.

### Packages

Build installable packages with:

```sh
make av-ws-bridge-packages
```

This produces:

- `av-ws-bridge_<version>_amd64.deb`
- `av-ws-bridge_<version>_arm64.deb`
- `av-ws-bridge-<version>-1.x86_64.rpm`
- `AV-WS-Bridge-<version>-windows-amd64.zip`
- `AV-WS-Bridge-<version>-macos-arm64.zip`
- `AV-WS-Bridge-<version>-macos-amd64.zip`
- `AV-WS-Bridge-<version>-SHA256SUMS`

The Debian and RPM packages install the `av-ws-bridge` binary, application launcher, icon and
system-wide autostart entry. Release builds are attached to GitHub releases; the Linux amd64
packages are also published in the hosted APT and DNF repositories.

Package builds require `dpkg-deb` and `rpmbuild` in addition to Go.

## Config file

With no device options, the bridge loads:

```text
~/.config/AV-WS-Bridge/config.json
```

If it does not exist, a starter config with one `v1hd` device on `auto` is created. The example
`packaging/av-ws-bridge/config.example.json` is copied beside the built binaries. Use `-config` to
select another file:

```sh
av-ws-bridge -config /etc/av-ws-bridge/config.json
```

Example:

```json
{
  "version": 1,
  "listen": "0.0.0.0:9123",
  "token": "shared-secret",
  "tray": true,
  "baud": 31250,
  "reconnectSeconds": 3,
  "devices": [
    {
      "id": "v1hd",
      "model": "v1hd",
      "midi": "/dev/snd/by-id/usb-Roland_V-1HD_1234-00",
      "channel": 1
    },
    {
      "id": "x32",
      "model": "x32",
      "midi": "tcp://127.0.0.1:7000"
    },
    {
      "id": "generic",
      "model": "generic",
      "midi": "/dev/snd/by-id/usb-KUWEE_Technology_MIDI_Pedal_CD70134331323033-00"
    }
  ]
}
```

Config values provide defaults; explicit command-line flags override them. Device flags such as
`-device`, `-model`, `-midi` or `-channel` switch to command-line device mode and ignore the config
file. The config is written with mode `0600`.

A configured device does not need to be connected at startup. The bridge keeps retrying its MIDI
transport every `reconnectSeconds` and reconnects automatically after a cable, USB, serial or TCP
disconnect. Use explicit raw MIDI paths when several devices are connected; `auto` selects the first
available ALSA raw MIDI device. The tray menu shows each device as connected or disconnected, exposes **Reconnect now**
and **MIDI device** selection, opens the config file, and saves manual MIDI-device changes back to
the config.

## Run

Linux with a class-compliant USB MIDI device:

```sh
./av-ws-bridge-linux-amd64 -listen 0.0.0.0:9123 -model v1hd -midi auto -token 'shared-secret'
```

`-midi auto` chooses the first raw ALSA MIDI device and falls back to PipeWire when no raw
device is available. Use `-list` to print available ALSA, serial and PipeWire devices, or specify
one. Prefer stable `/dev/snd/by-id/...` paths for repeatable ALSA connections:

```sh
./av-ws-bridge -model generic -midi '/dev/snd/by-id/usb-KUWEE_Technology_MIDI_Pedal_CD70134331323033-00' -token 'shared-secret'
```

Serial MIDI adapter:

```sh
./av-ws-bridge -model v1hd -midi serial:/dev/ttyUSB0 -baud 31250 -token 'shared-secret'
```

TCP MIDI relay:

```sh
./av-ws-bridge -model v1hd -midi tcp://127.0.0.1:7000 -token 'shared-secret'
```

Windows and macOS builds support `serial:` and `tcp://` transports. Linux also supports direct
ALSA raw MIDI devices and PipeWire MIDI.

### PipeWire MIDI

Linux can use PipeWire MIDI sources, including Bluetooth MIDI devices exposed through PipeWire's
MIDI bridge. Select the first preferred PipeWire source automatically:

```sh
./av-ws-bridge -model generic -midi pipewire
```

Or select a specific `pw-link -o` source:

```sh
./av-ws-bridge -model generic \
  -midi 'pipewire:Midi-Bridge:MIDI Pedal: Bluetooth (capture)'
```

`-list` includes PipeWire sources and their stable port names. The tray device menu also lists them.
PipeWire MIDI input requires `pw-link`, `aconnect` and `aseqdump` (normally from `pipewire-utils`
and `alsa-utils`). PipeWire sources are currently read-only; use an ALSA raw, serial or TCP
transport when the bridge needs to send MIDI back to the device.

V-1HD and X32 in one bridge process:

```sh
./av-ws-bridge -listen 0.0.0.0:9123 -token 'shared-secret' \
  -device 'id=v1hd,model=v1hd,midi=/dev/snd/midiC1D0,channel=1' \
  -device 'id=x32,model=x32,midi=/dev/snd/midiC2D0'
```

`-device` is repeatable and accepts:

- `id` — URL-safe device name, defaulting to the model name
- `model` — `v1hd`, `x32` or `generic`
- `midi` — `auto`, `pipewire[:source]`, raw ALSA path, `serial:<device>` or `tcp://host:port`
- `channel` — V-1HD MIDI channel, default 1
- `baud` — optional per-device serial baud rate

A bare `-device` value can also be a MIDI path or transport such as
`/dev/snd/by-id/usb-KUWEE_Technology_MIDI_Pedal_CD70134331323033-00`. It uses the `-model` flag and
derives a device id from the path. ALSA `by-id` and `by-path` aliases often point at a `controlC*`
node rather than the raw `midiC*D*` node; the bridge resolves the card to its raw MIDI device
automatically and keeps the stable alias for reconnects.

```sh
./av-ws-bridge -model generic \
  -device '/dev/snd/by-id/usb-KUWEE_Technology_MIDI_Pedal_CD70134331323033-00'
```

When no `-device` is given and no device flags are used, the config file supplies the devices. With
explicit `-model`, `-midi`, `-channel` or `-device` options, the legacy single-device form creates
one device with the id `default`. The first configured device is the default device.

Endpoints:

```text
ws://client-computer:9123/ws              default device
ws://client-computer:9123/ws/v1hd         device by id
ws://client-computer:9123/ws/x32          device by id
http://client-computer:9123/health        aggregate bridge health
http://client-computer:9123/devices       device list and state
```

Use `?token=shared-secret` on WebSocket, firmware and status requests when a token is configured.
Device IDs appear in `hello`, health and the `/devices` response.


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
- **Quit AV-WS-Bridge**

Use `-tray=false` for headless/server use.

On Linux, the tray device list includes PipeWire MIDI sources such as Bluetooth MIDI pedals. Selecting
one stores a `pipewire:` device specification.

Desktop files are included in `packaging/av-ws-bridge/`:

- `av-ws-bridge.desktop` — application launcher
- `av-ws-bridge-autostart.desktop` — login autostart entry
- `av-ws-bridge.svg` — application icon

`make av-ws-bridge` copies them beside the binaries in `dist/av-ws-bridge/`.

Install for the current user:

```sh
install -Dm755 dist/av-ws-bridge/av-ws-bridge-linux-amd64 ~/.local/bin/av-ws-bridge
install -Dm644 packaging/av-ws-bridge/av-ws-bridge.desktop ~/.local/share/applications/av-ws-bridge.desktop
install -Dm644 packaging/av-ws-bridge/av-ws-bridge-autostart.desktop ~/.config/autostart/av-ws-bridge.desktop
install -Dm644 packaging/av-ws-bridge/av-ws-bridge.svg ~/.local/share/icons/hicolor/scalable/apps/av-ws-bridge.svg
```

Update the desktop `Exec` path if the binary is not on `PATH`. The desktop and autostart entries run
`av-ws-bridge` without device flags, so they use the user config file. Add or change devices there.

## Firmware update over SysEx

The bridge can send firmware images as MIDI System Exclusive messages. Select a device's
**Update firmware…** from the tray menu to choose a file, or open:

```text
http://client-computer:9123/firmware?device=x32&token=shared-secret
```

Without `device`, the default device's firmware page is used.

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
./av-ws-bridge -device 'id=x32,model=x32,midi=/dev/snd/midiC2D0' \
  -firmware update.syx -firmware-device x32
```

The command sends the file and exits. Without `-firmware-device`, the default device is used. A
disconnected device is connected on demand before the transfer. Do not power off the mixer while
messages are being sent.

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

X32 commands use `target` and `number`:

```json
{"type":"command","id":"1","command":"fader","target":"dca","number":1,"value":95}
{"type":"command","id":"2","command":"mute","target":"channel","number":4,"active":true}
{"type":"command","id":"3","command":"pan","target":"matrix","number":6,"value":64}
```

Targets are `channel`, `aux`, `fx`, `bus`, `matrix`, `main`, `mainc` and `dca`. X32 state
broadcasts contain the monitored values:

```json
{"type":"state","state":{"faders":{"dca1":95,"ch4":100},"mutes":{"dca1":false,"ch4":true},"pans":{"matrix6":64}}}
```

### MIDI controller events

Generic controller devices broadcast every MIDI event, including generated chords:

```json
{"type":"midi","device":"generic","events":[{"type":"noteOn","channel":1,"number":36,"value":127,"raw":[144,36,127]},{"type":"chord","chord":["note:1:36","note:1:38"],"chordName":"Note 36 (ch 1) + Note 38 (ch 1)"}]}
```

Connection changes are broadcast as:

```json
{"type":"connection","device":"generic","connected":true,"error":""}
```

## Service Maestro configuration

Enable **AV Bridge** under Settings → External adapters, then configure it under Settings → AV
Bridge. The adapter supports:

- Multiple AV-WS-Bridge connections, each with its own URL and local encrypted token.
- Multiple discovered devices per connection.
- Per-device enable/disable and configuration by model.

For each connection, enter the bridge HTTP or WebSocket base URL, then use **Discover devices**.
Enable the devices to use. A bridge URL such as `http://client-computer:9123` or
`ws://client-computer:9123/ws` is accepted; device WebSocket paths are built automatically.

Device types:

- `v1hd` — bank A/B inputs, transformer A/B, transformer slider and output fade appear on the Live
  page for each enabled V-1HD device.
- `x32` — configure the DCA, channel, matrix, bus, aux, FX or main sliders in Settings → AV Bridge.
  Each enabled X32 device gets its own monitor/control panel on the Live page.
- `generic` — no fixed Live controls. The settings panel shows received MIDI events and chord events;
  use **Map** or **Add mapping** to send a matching event to a Service Maestro API endpoint.

Generic mappings match event type, channel, number, value and chord name. Each numeric field can
match **Any**, **No value** (the event must not include that field) or an exact number; `0` is a
real MIDI value and is distinct from an absent field. The target method, API path and JSON body are
editable and support placeholders such as `{{event}}`, `{{type}}`, `{{channel}}`, `{{number}}`,
`{{value}}`, `{{chord}}`, `{{chordName}}` and `{{raw}}`. Mappings use an internal admin session and
cannot target authentication, user, integration, MQTT, MIDI, security, activity, Git, settings or
transfer endpoints.

For a remote clicker, map buttons to `POST /api/live/r-next` and `POST /api/live/r-prev`. The Live
transport **R-Clicker 2** toggle chooses whether those endpoints move the Service Maestro live
queue or send the configured OBS Page Next/Previous keys (default Right/Left) through the OBS
Browser HID source.

The AV Bridge adapter supports Off, Local and Shared modes. Connections, devices, X32 slider
configuration and mappings follow shared settings; bridge tokens stay local. Use **Show in** in
the AV Bridge settings to place its controls on **Live**, **Automate**, or its own **AV Bridge**
page.

### X32 adapter and dynamic sliders

Enable **X32** under Settings → External adapters, then set the X32 bridge WebSocket URL and token
under Settings → X32. With multi-device mode, use the X32 endpoint on the same bridge:

```text
ws://client-computer:9123/ws/x32
```

X32 sliders appear only when the bridge reports the `x32` model.

The Live page shows an X32 panel. Its add-slider row selects a target type and number; the current
selection is saved in the browser so each operator can choose their own DCA, channel, matrix, bus,
aux, FX or main faders. Sliders monitor incoming X32 MIDI and send fader changes back to the desk.
Each slider also has a mute button. Use **Remove** to drop a slider from the panel.

The standalone X32 adapter remains available for single-device setups. The AV Bridge adapter can
also manage multiple X32 devices alongside V-1HD and generic devices.

### MIDI controller adapter

The standalone **MIDI controller** adapter remains available for a single generic device. The AV
Bridge adapter can also manage generic devices and their event mappings directly.

The page shows the latest MIDI events, including chords with their ordered names. Use **Map** on an
event to create an API mapping. A mapping matches event type, channel, number, value and optional
chord name. Each numeric field can match **Any**, **No value** (the event must not include that
field) or an exact number; `0` is a real MIDI value and is distinct from an absent field. The target
method, API path and JSON body are editable and support placeholders such as `{{event}}`,
`{{type}}`, `{{channel}}`, `{{number}}`, `{{value}}`, `{{chord}}`, `{{chordName}}` and `{{raw}}`.

Mappings use an internal admin session and cannot target authentication, user, integration, MQTT,
MIDI, security, activity, Git, settings or transfer endpoints.
