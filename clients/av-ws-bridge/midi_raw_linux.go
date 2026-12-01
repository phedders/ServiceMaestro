//go:build linux

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
)

type rawTransport struct {
	*os.File
	path string
}

func (r *rawTransport) Description() string {
	return r.path
}

func rawMIDIDevices() []string {
	matches, _ := filepath.Glob("/dev/snd/midiC*D*")
	sort.Strings(matches)
	return matches
}

func openRawTransport(requested string) (Transport, error) {
	path := requested
	if path == "" {
		devices := rawMIDIDevices()
		if len(devices) == 0 {
			return nil, fmt.Errorf("no ALSA raw MIDI device found under /dev/snd/midiC*D*; specify -midi tcp://host:port or -midi serial:<device>")
		}
		path = devices[0]
	}
	file, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return nil, fmt.Errorf("open raw MIDI device %s: %w", path, err)
	}
	return &rawTransport{File: file, path: path}, nil
}
