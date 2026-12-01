package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync"
)

type State struct {
	InputA       int  `json:"inputA"`
	InputB       int  `json:"inputB"`
	TransformerA bool `json:"transformerA"`
	TransformerB bool `json:"transformerB"`
	Fader        int  `json:"fader"`
	OutputFade   int  `json:"outputFade"`

	bankMSB int
	bankLSB int
}

type WsMessage struct {
	Type    string `json:"type"`
	ID      string `json:"id,omitempty"`
	Command string `json:"command,omitempty"`
	Bank    string `json:"bank,omitempty"`
	Input   int    `json:"input,omitempty"`
	Active  *bool  `json:"active,omitempty"`
	Value   *int   `json:"value,omitempty"`
	Bytes   []int  `json:"bytes,omitempty"`
}

type StateMessage struct {
	Type  string `json:"type"`
	State State  `json:"state"`
}

type AckMessage struct {
	Type string `json:"type"`
	ID   string `json:"id,omitempty"`
}

type ErrorMessage struct {
	Type  string `json:"type"`
	ID    string `json:"id,omitempty"`
	Error string `json:"error"`
}

func status(channel, kind, data1, data2 byte) byte {
	return kind | ((channel - 1) & 0x0f)
}

func cc(channel byte, controller, value byte) []byte {
	return []byte{status(channel, 0xb0, 0, 0), controller, value}
}

func program(channel byte, value byte) []byte {
	return []byte{status(channel, 0xc0, 0, 0), value}
}

func clamp7(value int) byte {
	if value < 0 {
		return 0
	}
	if value > 127 {
		return 127
	}
	return byte(value)
}

func (s *State) command(message WsMessage, channel byte) ([]byte, error) {
	switch strings.ToLower(message.Command) {
	case "input":
		bank := strings.ToUpper(strings.TrimSpace(message.Bank))
		if bank != "A" && bank != "B" {
			return nil, fmt.Errorf("bank must be A or B")
		}
		if message.Input < 1 || message.Input > 4 {
			return nil, fmt.Errorf("input must be 1-4")
		}
		msb := byte(0)
		if bank == "B" {
			msb = 1
		}
		s.bankMSB = int(msb)
		s.bankLSB = 0
		if bank == "A" {
			s.InputA = message.Input
		} else {
			s.InputB = message.Input
		}
		return append(append(cc(channel, 0, msb), cc(channel, 32, 0)...), program(channel, byte(message.Input-1))...), nil
	case "transformer":
		bank := strings.ToUpper(strings.TrimSpace(message.Bank))
		if bank != "A" && bank != "B" {
			return nil, fmt.Errorf("bank must be A or B")
		}
		active := message.Active != nil && *message.Active
		value := byte(0)
		if active {
			value = 127
		}
		if bank == "A" {
			s.TransformerA = active
		} else {
			s.TransformerB = active
		}
		controller := byte(20)
		if bank == "B" {
			controller = 21
		}
		return cc(channel, controller, value), nil
	case "fader":
		if message.Value == nil {
			return nil, fmt.Errorf("value is required")
		}
		value := clamp7(*message.Value)
		s.Fader = int(value)
		return cc(channel, 17, value), nil
	case "outputfade", "output_fade", "fade":
		if message.Value == nil {
			return nil, fmt.Errorf("value is required")
		}
		value := clamp7(*message.Value)
		s.OutputFade = int(value)
		return cc(channel, 25, value), nil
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
		return nil, fmt.Errorf("unknown command %q", message.Command)
	}
}

func (s *State) handleMIDI(data []byte, changed func()) {
	for index := 0; index < len(data); {
		statusByte := data[index]
		if statusByte >= 0xf0 {
			// Ignore system messages and any trailing data for this simple bridge.
			break
		}
		if statusByte < 0x80 {
			index++
			continue
		}
		kind := statusByte & 0xf0
		length := 2
		switch kind {
		case 0xc0, 0xd0:
			length = 1
		case 0x80, 0x90, 0xa0, 0xb0, 0xe0:
			length = 2
		default:
			index++
			continue
		}
		if index+length >= len(data) {
			break
		}
		data1 := data[index+1]
		var data2 byte
		if length == 2 {
			data2 = data[index+2]
		}
		switch kind {
		case 0xb0:
			switch data1 {
			case 0:
				s.bankMSB = int(data2)
			case 32:
				s.bankLSB = int(data2)
			case 17:
				s.Fader = int(data2)
				changed()
			case 20:
				s.TransformerA = data2 >= 64
				changed()
			case 21:
				s.TransformerB = data2 >= 64
				changed()
			case 25:
				s.OutputFade = int(data2)
				changed()
			}
		case 0xc0:
			bank := s.bankMSB
			if bank == 0 {
				s.InputA = int(data1) + 1
				changed()
			} else if bank == 1 {
				s.InputB = int(data1) + 1
				changed()
			}
		}
		index += length + 1
	}
}

type StateStore struct {
	mu    sync.RWMutex
	state State
}

func (s *StateStore) snapshot() State {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state
}

func (s *StateStore) update(fn func(*State) ([]byte, error), channel byte) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return fn(&s.state)
}

func (s *StateStore) applyMidi(data []byte) (State, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	changed := false
	s.state.handleMIDI(data, func() { changed = true })
	return s.state, changed
}

func (s *StateStore) applyCommand(message WsMessage, channel byte) ([]byte, State, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out, err := s.state.command(message, channel)
	if err != nil {
		return nil, s.state, err
	}
	return out, s.state, nil
}

func stateJSON(state State) []byte {
	data, _ := json.Marshal(StateMessage{Type: "state", State: state})
	return data
}
