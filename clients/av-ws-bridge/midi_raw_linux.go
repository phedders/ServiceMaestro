//go:build linux

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

type rawTransport struct {
	*os.File
	path        string
	description string
}

func (r *rawTransport) Description() string {
	return r.description
}

// resolveRawMIDIPath accepts a raw MIDI node or a stable /dev/snd/by-id or
// /dev/snd/by-path alias. ALSA often points the stable aliases at controlC*
// rather than midiC*D*, so map the card number to its raw MIDI node.
func resolveRawMIDIPath(requested string) (string, error) {
	resolved, err := filepath.EvalSymlinks(requested)
	if err != nil {
		return "", err
	}
	base := filepath.Base(resolved)
	if strings.HasPrefix(base, "midiC") {
		return resolved, nil
	}
	if strings.HasPrefix(base, "controlC") {
		card := strings.TrimPrefix(base, "controlC")
		matches, _ := filepath.Glob(fmt.Sprintf("/dev/snd/midiC%sD*", card))
		sort.Strings(matches)
		if len(matches) > 0 {
			return matches[0], nil
		}
		return "", fmt.Errorf("%s points to %s, which has no raw MIDI device", requested, resolved)
	}
	return "", fmt.Errorf("%s does not resolve to a raw MIDI device", requested)
}

func rawMIDIDevices() []string {
	actual, _ := filepath.Glob("/dev/snd/midiC*D*")
	sort.Strings(actual)
	aliases := make(map[string]string)
	for _, pattern := range []string{"/dev/snd/by-id/*", "/dev/snd/by-path/*"} {
		found, _ := filepath.Glob(pattern)
		sort.Strings(found)
		for _, alias := range found {
			resolved, err := resolveRawMIDIPath(alias)
			if err != nil {
				continue
			}
			if _, exists := aliases[resolved]; !exists {
				aliases[resolved] = alias
			}
		}
	}
	devices := make([]string, 0, len(actual))
	seen := make(map[string]bool)
	for _, path := range actual {
		if alias, ok := aliases[path]; ok {
			if !seen[alias] {
				seen[alias] = true
				devices = append(devices, alias)
			}
			continue
		}
		if !seen[path] {
			seen[path] = true
			devices = append(devices, path)
		}
	}
	for resolved, alias := range aliases {
		if !seen[resolved] && !seen[alias] {
			seen[alias] = true
			devices = append(devices, alias)
		}
	}
	sort.Strings(devices)
	return devices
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
	resolved, err := resolveRawMIDIPath(path)
	if err != nil {
		return nil, fmt.Errorf("resolve raw MIDI device %s: %w", path, err)
	}
	file, err := os.OpenFile(resolved, os.O_RDWR, 0)
	if err != nil {
		return nil, fmt.Errorf("open raw MIDI device %s: %w", resolved, err)
	}
	return &rawTransport{File: file, path: resolved, description: path}, nil
}
