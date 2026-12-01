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
		return openRawTransport("")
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
	return nil, fmt.Errorf("unsupported MIDI transport %q; use auto, /dev/snd/midiC*D*, tcp://host:port or serial:<device>", spec)
}
