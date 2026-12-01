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
	patterns := []string{
		"/dev/snd/midiC*D*",
		"/dev/snd/by-id/*",
		"/dev/snd/by-path/*",
	}
	seen := make(map[string]bool)
	matches := make([]string, 0)
	for _, pattern := range patterns {
		found, _ := filepath.Glob(pattern)
		for _, device := range found {
			if seen[device] {
				continue
			}
			seen[device] = true
			matches = append(matches, device)
		}
	}
	sort.Strings(matches)
	return matches
}

func openRawTransport(requested string) (Transport, error) {
	path := requested
	if path == "" {
		devices := rawMIDIDevices()
		if len(devices) == 0 {
			return nil, fmt.Errorf("no ALSA raw MIDI device found; specify -midi /dev/snd/by-id/..., -midi /dev/snd/midiC*D*, -midi tcp://host:port or -midi serial:<device>")
		}
		path = devices[0]
	}
	file, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return nil, fmt.Errorf("open raw MIDI device %s: %w", path, err)
	}
	return &rawTransport{File: file, path: path}, nil
}
