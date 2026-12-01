package main

import (
	"fmt"
	"strings"
)

type V1HDModel struct {
	inputA       int
	inputB       int
	transformerA bool
	transformerB bool
	fader        int
	outputFade   int
	bankMSB      int
	bankLSB      int
}

func init() {
	registerModel("v1hd", func() Model {
		return &V1HDModel{}
	})
}

func (m *V1HDModel) Name() string {
	return "v1hd"
}

func (m *V1HDModel) Description() string {
	return "Roland V-1HD (MIDI)"
}

func (m *V1HDModel) Commands() []string {
	return []string{"input", "transformer", "fader", "outputFade", "raw"}
}

func (m *V1HDModel) Snapshot() map[string]any {
	return map[string]any{
		"inputA":       m.inputA,
		"inputB":       m.inputB,
		"transformerA": m.transformerA,
		"transformerB": m.transformerB,
		"fader":        m.fader,
		"outputFade":   m.outputFade,
	}
}

func status(channel, kind byte) byte {
	return kind | ((channel - 1) & 0x0f)
}

func cc(channel byte, controller, value byte) []byte {
	return []byte{status(channel, 0xb0), controller, value}
}

func program(channel byte, value byte) []byte {
	return []byte{status(channel, 0xc0), value}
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

func (m *V1HDModel) Command(message WsMessage, channel byte) ([]byte, error) {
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
		m.bankMSB = int(msb)
		m.bankLSB = 0
		if bank == "A" {
			m.inputA = message.Input
		} else {
			m.inputB = message.Input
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
			m.transformerA = active
		} else {
			m.transformerB = active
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
		m.fader = int(value)
		return cc(channel, 17, value), nil
	case "outputfade", "output_fade", "fade":
		if message.Value == nil {
			return nil, fmt.Errorf("value is required")
		}
		value := clamp7(*message.Value)
		m.outputFade = int(value)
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
		return nil, fmt.Errorf("unknown V-1HD command %q", message.Command)
	}
}

func (m *V1HDModel) ParseMIDI(data []byte) bool {
	changed := false
	for index := 0; index < len(data); {
		statusByte := data[index]
		if statusByte >= 0xf0 {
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
				m.bankMSB = int(data2)
			case 32:
				m.bankLSB = int(data2)
			case 17:
				m.fader = int(data2)
				changed = true
			case 20:
				m.transformerA = data2 >= 64
				changed = true
			case 21:
				m.transformerB = data2 >= 64
				changed = true
			case 25:
				m.outputFade = int(data2)
				changed = true
			}
		case 0xc0:
			if m.bankMSB == 0 {
				m.inputA = int(data1) + 1
				changed = true
			} else if m.bankMSB == 1 {
				m.inputB = int(data1) + 1
				changed = true
			}
		}
		index += length + 1
	}
	return changed
}
