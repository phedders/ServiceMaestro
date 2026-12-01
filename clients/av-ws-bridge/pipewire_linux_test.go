//go:build linux

package main

import "testing"

func TestParsePipeWireSources(t *testing.T) {
	output := `Midi-Bridge:MIDI Pedal: Bluetooth (capture)
Midi-Bridge:Midi Through: Port-0 (capture)
alsa_output.usb-Focusrite_Scarlett:monitor_FL
bluez_midi.B5_69_E1_14_E4_EC:out
`
	sources := parsePipeWireSources(output)
	if len(sources) != 2 {
		t.Fatalf("sources = %+v", sources)
	}
	if sources[0] != "Midi-Bridge:MIDI Pedal: Bluetooth (capture)" {
		t.Fatalf("first source = %q", sources[0])
	}
	if sources[1] != "Midi-Bridge:Midi Through: Port-0 (capture)" {
		t.Fatalf("second source = %q", sources[1])
	}
}

func TestParseAconnect(t *testing.T) {
	ports := parseAconnect(`client 14: 'Midi Through' [type=kernel]
    0 'Midi Through Port-0'
client 128: 'MIDI Pedal' [type=user,pid=27817]
    0 'MIDI Pedal Bluetooth'
`)
	if len(ports) != 2 {
		t.Fatalf("ports = %+v", ports)
	}
	if ports[0].client != 14 || ports[0].port != 0 || ports[0].clientName != "Midi Through" {
		t.Fatalf("first port = %+v", ports[0])
	}
	if ports[1].client != 128 || ports[1].portName != "MIDI Pedal Bluetooth" {
		t.Fatalf("second port = %+v", ports[1])
	}
}

func TestParseAseqDumpLine(t *testing.T) {
	tests := []struct {
		line string
		want []byte
	}{
		{" 14:0   Note on                 0, note 36, velocity 127", []byte{0x90, 36, 127}},
		{" 14:0   Note off                0, note 36, velocity 0", []byte{0x80, 36, 0}},
		{" 14:0   Control change          0, controller 20, value 100", []byte{0xb0, 20, 100}},
		{" 14:0   Program change          0, program 5", []byte{0xc0, 5}},
		{" 14:0   Pitch bend              0, value 0", []byte{0xe0, 0x00, 0x40}},
		{" 14:0   Channel aftertouch      0, value 64", []byte{0xd0, 64}},
		{" 14:0   Polyphonic aftertouch   0, note 36, value 48", []byte{0xa0, 36, 48}},
		{" 14:0   System exclusive           F0 7D 01 02 F7", []byte{0xf0, 0x7d, 0x01, 0x02, 0xf7}},
	}
	for _, test := range tests {
		got := parseAseqDumpLine(test.line)
		if len(got) != len(test.want) {
			t.Fatalf("%q = %v want %v", test.line, got, test.want)
		}
		for index := range got {
			if got[index] != test.want[index] {
				t.Fatalf("%q = %v want %v", test.line, got, test.want)
			}
		}
	}
}
