package main

import (
	"path/filepath"
	"sort"

	"go.bug.st/serial"
)

type MidiDevice struct {
	Label string
	Spec  string
}

func discoverDevices() []MidiDevice {
	devices := make([]MidiDevice, 0)
	for _, path := range rawMIDIDevices() {
		devices = append(devices, MidiDevice{
			Label: "ALSA: " + filepath.Base(path),
			Spec:  path,
		})
	}
	if ports, err := serial.GetPortsList(); err == nil {
		for _, port := range ports {
			devices = append(devices, MidiDevice{
				Label: "Serial: " + port,
				Spec:  "serial:" + port,
			})
		}
	}
	devices = append(devices, pipeWireDevices()...)
	sort.Slice(devices, func(i, j int) bool {
		return devices[i].Label < devices[j].Label
	})
	return devices
}
