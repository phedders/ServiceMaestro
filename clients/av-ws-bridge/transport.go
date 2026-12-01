package main

import (
	"fmt"
	"io"
	"strings"
)

type Transport interface {
	io.Reader
	io.Writer
	io.Closer
	Description() string
}

func openTransport(spec string, baud int) (Transport, error) {
	value := strings.TrimSpace(spec)
	if value == "" || value == "auto" {
		transport, err := openRawTransport("")
		if err == nil {
			return transport, nil
		}
		if len(pipeWireDevices()) > 0 {
			return openPipeWireTransport("")
		}
		return nil, err
	}
	if value == "pipewire" || value == "pw" {
		return openPipeWireTransport("")
	}
	if strings.HasPrefix(value, "pipewire:") {
		return openPipeWireTransport(strings.TrimPrefix(value, "pipewire:"))
	}
	if strings.HasPrefix(value, "pw:") {
		return openPipeWireTransport(strings.TrimPrefix(value, "pw:"))
	}
	if strings.HasPrefix(value, "tcp://") {
		return openTCPTransport(strings.TrimPrefix(value, "tcp://"))
	}
	if strings.HasPrefix(value, "serial://") {
		return openSerialTransport(strings.TrimPrefix(value, "serial://"), baud)
	}
	if strings.HasPrefix(value, "serial:") {
		return openSerialTransport(strings.TrimPrefix(value, "serial:"), baud)
	}
	if strings.HasPrefix(value, "/dev/") || strings.HasPrefix(value, "COM") {
		if strings.HasPrefix(value, "COM") {
			return openSerialTransport(value, baud)
		}
		return openRawTransport(value)
	}
	return nil, fmt.Errorf("unsupported MIDI transport %q; use auto, pipewire[:source], /dev/snd/by-id/..., /dev/snd/midiC*D*, tcp://host:port or serial:<device>", spec)
}
