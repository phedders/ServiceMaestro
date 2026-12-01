//go:build !linux

package main

import "fmt"

func pipeWireDevices() []MidiDevice {
	return nil
}

func openPipeWireTransport(_ string) (Transport, error) {
	return nil, fmt.Errorf("PipeWire MIDI transport is only available on Linux")
}
