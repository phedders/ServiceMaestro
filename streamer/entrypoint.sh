#!/bin/sh
set -e

# Chromecast audio is captured from a per-cast PulseAudio null sink. Start a
# private PulseAudio server in the container so Chromium and ffmpeg share it.
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp/pulse}"
mkdir -p "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_RUNTIME_DIR"
if command -v pulseaudio >/dev/null 2>&1; then
  pulseaudio --start --exit-idle-time=-1 >/tmp/pulseaudio.log 2>&1 || true
fi

exec "$@"
