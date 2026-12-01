//go:build !linux

package main

import "fmt"

func rawMIDIDevices() []string {
	return nil
}

func openRawTransport(requested string) (Transport, error) {
	return nil, fmt.Errorf("direct MIDI device access is available on Linux only; use -midi tcp://host:port or -midi serial:<device> on this platform")
}
