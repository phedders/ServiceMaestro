package main

import (
	"bytes"
	"fmt"
	"strings"
	"time"
)

type ChocolateModel struct {
	pending     []byte
	running     byte
	events      []MidiEvent
	chordFirst  string
	chordOrder  []string
	chordLabels map[string]string
	chordSeen   map[string]bool
}

func init() {
	registerModel("chocolate", func() Model {
		return &ChocolateModel{}
	})
}

func (m *ChocolateModel) Name() string {
	return "chocolate"
}

func (m *ChocolateModel) Description() string {
	return "M-VAVE Chocolate MIDI Foot Controller (BT 4)"
}

func (m *ChocolateModel) Commands() []string {
	return []string{"raw"}
}

func (m *ChocolateModel) Snapshot() map[string]any {
	return map[string]any{}
}

func (m *ChocolateModel) Command(message WsMessage, _ byte) ([]byte, error) {
	if message.Command != "raw" || len(message.Bytes) == 0 {
		return nil, fmt.Errorf("chocolate controller accepts only raw outgoing MIDI")
	}
	out := make([]byte, len(message.Bytes))
	for index, value := range message.Bytes {
		if value < 0 || value > 255 {
			return nil, fmt.Errorf("raw byte out of range")
		}
		out[index] = byte(value)
	}
	return out, nil
}

func (m *ChocolateModel) TakeMidiEvents() []MidiEvent {
	events := m.events
	m.events = nil
	return events
}

func rawInts(data []byte) []int {
	raw := make([]int, len(data))
	for index, value := range data {
		raw[index] = int(value)
	}
	return raw
}

func (m *ChocolateModel) emit(kind string, status, channel, number, value int, data []byte) {
	m.record(MidiEvent{
		Type:      kind,
		Channel:   channel,
		Status:    status,
		Number:    number,
		Value:     value,
		Data:      rawInts(data),
		Raw:       rawInts(data),
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
	})
}

func chordButton(event MidiEvent) (press, release bool, key, label string) {
	switch event.Type {
	case "noteOn":
		press = true
	case "noteOff":
		release = true
	case "controlChange":
		switch event.Value {
		case 127:
			press = true
		case 0:
			release = true
		default:
			return false, false, "", ""
		}
	default:
		return false, false, "", ""
	}
	if event.Type == "noteOn" || event.Type == "noteOff" {
		key = fmt.Sprintf("note:%d:%d", event.Channel, event.Number)
		label = fmt.Sprintf("Note %d (ch %d)", event.Number, event.Channel)
	} else {
		key = fmt.Sprintf("cc:%d:%d", event.Channel, event.Number)
		label = fmt.Sprintf("CC %d (ch %d)", event.Number, event.Channel)
	}
	return press, release, key, label
}

func (m *ChocolateModel) record(event MidiEvent) {
	m.events = append(m.events, event)
	press, release, key, label := chordButton(event)
	if press {
		if m.chordFirst == "" {
			m.chordFirst = key
			m.chordOrder = nil
			m.chordLabels = make(map[string]string)
			m.chordSeen = make(map[string]bool)
		}
		if !m.chordSeen[key] {
			m.chordSeen[key] = true
			m.chordOrder = append(m.chordOrder, key)
			m.chordLabels[key] = label
		}
		return
	}
	if !release || m.chordFirst == "" {
		return
	}
	if key != m.chordFirst {
		return
	}
	if len(m.chordOrder) > 1 {
		names := make([]string, 0, len(m.chordOrder))
		for _, chordKey := range m.chordOrder {
			names = append(names, m.chordLabels[chordKey])
		}
		m.events = append(m.events, MidiEvent{
			Type:      "chord",
			Chord:     append([]string(nil), m.chordOrder...),
			ChordName: strings.Join(names, " + "),
			Timestamp: time.Now().UTC().Format(time.RFC3339Nano),
		})
	}
	m.chordFirst = ""
	m.chordOrder = nil
	m.chordLabels = nil
	m.chordSeen = nil
}

func (m *ChocolateModel) ParseMIDI(data []byte) bool {
	if len(data) == 0 {
		return false
	}
	if len(m.pending)+len(data) > 65536 {
		m.pending = m.pending[:0]
		m.running = 0
	}
	m.pending = append(m.pending, data...)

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
			message := m.pending[:end+1]
			copy := append([]byte(nil), message...)
			m.emit("sysex", int(status), 0, 0, 0, copy)
			m.pending = m.pending[end+1:]
			m.running = 0
			continue
		}

		if hasStatus && status >= 0xf8 {
			message := m.pending[:1]
			kind := map[byte]string{
				0xf8: "clock",
				0xfa: "start",
				0xfb: "continue",
				0xfc: "stop",
				0xfe: "activeSensing",
				0xff: "reset",
			}[status]
			if kind == "" {
				kind = "other"
			}
			m.emit(kind, int(status), 0, 0, 0, append([]byte(nil), message...))
			m.pending = m.pending[1:]
			continue
		}

		if hasStatus && status == 0xf7 {
			m.emit("sysexEnd", int(status), 0, 0, 0, append([]byte(nil), m.pending[:1]...))
			m.pending = m.pending[1:]
			m.running = 0
			continue
		}

		if hasStatus && status == 0xf6 {
			m.emit("tuneRequest", int(status), 0, 0, 0, append([]byte(nil), m.pending[:1]...))
			m.pending = m.pending[1:]
			m.running = 0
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
		message := append([]byte(nil), m.pending[:required]...)
		m.pending = m.pending[required:]
		if hasStatus {
			if status < 0xf0 {
				m.running = status
			} else {
				m.running = 0
			}
		}

		dataOnly := message
		if hasStatus {
			dataOnly = message[1:]
		}
		kind := "other"
		channel := 0
		number := 0
		value := 0
		switch status & 0xf0 {
		case 0x80:
			kind = "noteOff"
			channel = int(status&0x0f) + 1
			number = int(dataOnly[0])
			value = int(dataOnly[1])
		case 0x90:
			kind = "noteOn"
			channel = int(status&0x0f) + 1
			number = int(dataOnly[0])
			value = int(dataOnly[1])
			if value == 0 {
				kind = "noteOff"
			}
		case 0xa0:
			kind = "polyAftertouch"
			channel = int(status&0x0f) + 1
			number = int(dataOnly[0])
			value = int(dataOnly[1])
		case 0xb0:
			kind = "controlChange"
			channel = int(status&0x0f) + 1
			number = int(dataOnly[0])
			value = int(dataOnly[1])
		case 0xc0:
			kind = "programChange"
			channel = int(status&0x0f) + 1
			number = int(dataOnly[0])
		case 0xd0:
			kind = "channelPressure"
			channel = int(status&0x0f) + 1
			value = int(dataOnly[0])
		case 0xe0:
			kind = "pitchBend"
			channel = int(status&0x0f) + 1
			value = int(dataOnly[0]) | (int(dataOnly[1]) << 7)
		case 0xf0:
			switch status {
			case 0xf1:
				kind = "mtcQuarterFrame"
				value = int(dataOnly[0])
			case 0xf2:
				kind = "songPosition"
				value = int(dataOnly[0]) | (int(dataOnly[1]) << 7)
			case 0xf3:
				kind = "songSelect"
				value = int(dataOnly[0])
			default:
				kind = "other"
			}
		}
		m.emit(kind, int(status), channel, number, value, message)
	}
	return false
}
