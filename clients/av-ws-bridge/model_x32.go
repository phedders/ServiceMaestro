package main

import (
	"bytes"
	"fmt"
	"strings"
)

const (
	x32ChannelFaders = 1
	x32ChannelMutes  = 2
	x32ChannelPans   = 3
)

type X32Model struct {
	faders  map[string]int
	mutes   map[string]bool
	pans    map[string]int
	pending []byte
	running byte
}

func init() {
	registerModel("x32", func() Model {
		return newX32Model()
	})
}

func newX32Model() *X32Model {
	return &X32Model{
		faders: make(map[string]int),
		mutes:  make(map[string]bool),
		pans:   make(map[string]int),
	}
}

func (m *X32Model) Name() string {
	return "x32"
}

func (m *X32Model) Description() string {
	return "Behringer X32 / M32 (MIDI)"
}

func (m *X32Model) Commands() []string {
	return []string{"fader", "mute", "pan", "raw"}
}

func copyIntMap(source map[string]int) map[string]int {
	copy := make(map[string]int, len(source))
	for key, value := range source {
		copy[key] = value
	}
	return copy
}

func copyBoolMap(source map[string]bool) map[string]bool {
	copy := make(map[string]bool, len(source))
	for key, value := range source {
		copy[key] = value
	}
	return copy
}

func (m *X32Model) Snapshot() map[string]any {
	return map[string]any{
		"faders": copyIntMap(m.faders),
		"mutes":  copyBoolMap(m.mutes),
		"pans":   copyIntMap(m.pans),
	}
}

func x32Target(target string, number int) (int, string, error) {
	target = strings.ToLower(strings.TrimSpace(target))
	numberRange := func(minimum, maximum int) error {
		if number < minimum || number > maximum {
			return fmt.Errorf("%s number must be %d-%d", target, minimum, maximum)
		}
		return nil
	}
	switch target {
	case "channel", "ch", "input":
		if err := numberRange(1, 32); err != nil {
			return 0, "", err
		}
		return number - 1, fmt.Sprintf("ch%d", number), nil
	case "aux", "auxin", "auxin1":
		if err := numberRange(1, 8); err != nil {
			return 0, "", err
		}
		return 32 + number - 1, fmt.Sprintf("aux%d", number), nil
	case "fx", "fxreturn", "fxreturn1":
		if err := numberRange(1, 8); err != nil {
			return 0, "", err
		}
		return 40 + number - 1, fmt.Sprintf("fx%d", number), nil
	case "bus", "mixbus":
		if err := numberRange(1, 16); err != nil {
			return 0, "", err
		}
		return 48 + number - 1, fmt.Sprintf("bus%d", number), nil
	case "matrix", "mtx":
		if err := numberRange(1, 6); err != nil {
			return 0, "", err
		}
		return 64 + number - 1, fmt.Sprintf("matrix%d", number), nil
	case "dca", "group":
		if err := numberRange(1, 8); err != nil {
			return 0, "", err
		}
		return 72 + number - 1, fmt.Sprintf("dca%d", number), nil
	case "main", "lr", "mainlr":
		return 70, "main", nil
	case "mainc", "mc", "center", "mono":
		return 71, "mainc", nil
	default:
		return 0, "", fmt.Errorf("unknown X32 target %q", target)
	}
}

func (m *X32Model) Command(message WsMessage, _ byte) ([]byte, error) {
	target := strings.ToLower(strings.TrimSpace(message.Command))
	switch target {
	case "fader":
		controller, key, err := x32Target(message.Target, message.Number)
		if err != nil {
			return nil, err
		}
		if message.Value == nil {
			return nil, fmt.Errorf("value is required")
		}
		value := clamp7(*message.Value)
		m.faders[key] = int(value)
		return []byte{0xb0, byte(controller), value}, nil
	case "mute":
		controller, key, err := x32Target(message.Target, message.Number)
		if err != nil {
			return nil, err
		}
		active := message.Active != nil && *message.Active
		m.mutes[key] = active
		value := byte(0)
		if active {
			value = 127
		}
		return []byte{0xb1, byte(controller), value}, nil
	case "pan":
		controller, key, err := x32Target(message.Target, message.Number)
		if err != nil {
			return nil, err
		}
		if message.Value == nil {
			return nil, fmt.Errorf("value is required")
		}
		value := clamp7(*message.Value)
		m.pans[key] = int(value)
		return []byte{0xb2, byte(controller), value}, nil
	case "raw":
		if len(message.Bytes) == 0 {
			return nil, fmt.Errorf("bytes is required")
		}
		out := make([]byte, len(message.Bytes))
		for index, value := range message.Bytes {
			if value < 0 || value > 255 {
				return nil, fmt.Errorf("raw byte out of range")
			}
			out[index] = byte(value)
		}
		return out, nil
	default:
		return nil, fmt.Errorf("unknown X32 command %q", message.Command)
	}
}

func x32Key(controller int) (string, bool) {
	switch {
	case controller >= 0 && controller <= 31:
		return fmt.Sprintf("ch%d", controller+1), true
	case controller >= 32 && controller <= 39:
		return fmt.Sprintf("aux%d", controller-31), true
	case controller >= 40 && controller <= 47:
		return fmt.Sprintf("fx%d", controller-39), true
	case controller >= 48 && controller <= 63:
		return fmt.Sprintf("bus%d", controller-47), true
	case controller >= 64 && controller <= 69:
		return fmt.Sprintf("matrix%d", controller-63), true
	case controller == 70:
		return "main", true
	case controller == 71:
		return "mainc", true
	case controller >= 72 && controller <= 79:
		return fmt.Sprintf("dca%d", controller-71), true
	default:
		return "", false
	}
}

func (m *X32Model) ParseMIDI(data []byte) bool {
	if len(data) == 0 {
		return false
	}
	if len(m.pending)+len(data) > 4096 {
		m.pending = m.pending[:0]
		m.running = 0
	}
	m.pending = append(m.pending, data...)
	changed := false
	for len(m.pending) > 0 {
		first := m.pending[0]
		hasStatus := first >= 0x80
		status := first
		if !hasStatus {
			if m.running == 0 {
				m.pending = m.pending[1:]
				continue
			}
			status = m.running
		}
		if hasStatus && status == 0xf0 {
			end := bytes.IndexByte(m.pending, 0xf7)
			if end < 0 {
				break
			}
			m.pending = m.pending[end+1:]
			m.running = 0
			continue
		}
		if hasStatus && (status >= 0xf8 || status == 0xf7 || status == 0xf6) {
			m.pending = m.pending[1:]
			continue
		}
		dataBytes := 2
		switch status & 0xf0 {
		case 0xc0, 0xd0:
			dataBytes = 1
		case 0xf0:
			dataBytes = 0
			switch status {
			case 0xf1, 0xf3:
				dataBytes = 1
			case 0xf2:
				dataBytes = 2
			}
		}
		required := dataBytes
		if hasStatus {
			required++
		}
		if len(m.pending) < required {
			break
		}
		var message []byte
		if hasStatus {
			message = m.pending[1 : 1+dataBytes]
		} else {
			message = m.pending[:dataBytes]
		}
		m.pending = m.pending[required:]
		if hasStatus {
			if status < 0xf0 {
				m.running = status
			} else {
				m.running = 0
			}
		}
		if status&0xf0 != 0xb0 || len(message) < 2 {
			continue
		}
		controller := int(message[0])
		value := int(message[1])
		key, ok := x32Key(controller)
		if !ok {
			continue
		}
		switch int(status & 0x0f) {
		case x32ChannelFaders - 1:
			if current, present := m.faders[key]; !present || current != value {
				m.faders[key] = value
				changed = true
			}
		case x32ChannelMutes - 1:
			muted := value >= 64
			if current, present := m.mutes[key]; !present || current != muted {
				m.mutes[key] = muted
				changed = true
			}
		case x32ChannelPans - 1:
			if current, present := m.pans[key]; !present || current != value {
				m.pans[key] = value
				changed = true
			}
		}
	}
	return changed
}
