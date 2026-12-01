package main

import (
	"bytes"
	"testing"
)

func TestX32FaderCommands(t *testing.T) {
	model := newX32Model()
	value := 95
	tests := []struct {
		target string
		number int
		wantCC byte
		key    string
	}{
		{"channel", 1, 0, "ch1"},
		{"channel", 32, 31, "ch32"},
		{"aux", 1, 32, "aux1"},
		{"fx", 8, 47, "fx8"},
		{"bus", 16, 63, "bus16"},
		{"matrix", 1, 64, "matrix1"},
		{"matrix", 6, 69, "matrix6"},
		{"dca", 1, 72, "dca1"},
		{"dca", 8, 79, "dca8"},
		{"main", 0, 70, "main"},
		{"mainc", 0, 71, "mainc"},
	}
	for _, test := range tests {
		out, err := model.Command(WsMessage{
			Command: "fader",
			Target:  test.target,
			Number:  test.number,
			Value:   &value,
		}, 1)
		if err != nil {
			t.Fatalf("%s %d: %v", test.target, test.number, err)
		}
		want := []byte{0xb0, test.wantCC, 95}
		if !bytes.Equal(out, want) {
			t.Fatalf("%s %d got %v want %v", test.target, test.number, out, want)
		}
		if model.faders[test.key] != 95 {
			t.Fatalf("%s key %s = %d", test.target, test.key, model.faders[test.key])
		}
	}
}

func TestX32MuteAndPanCommands(t *testing.T) {
	model := newX32Model()
	active := true
	out, err := model.Command(WsMessage{Command: "mute", Target: "dca", Number: 2, Active: &active}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(out, []byte{0xb1, 73, 127}) {
		t.Fatalf("mute got %v", out)
	}
	value := 64
	out, err = model.Command(WsMessage{Command: "pan", Target: "matrix", Number: 6, Value: &value}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(out, []byte{0xb2, 69, 64}) {
		t.Fatalf("pan got %v", out)
	}
}

func TestX32MonitorsFragmentedMIDI(t *testing.T) {
	model := newX32Model()
	if model.ParseMIDI([]byte{0xb0, 0x48}) {
		t.Fatal("partial message should not change state")
	}
	if !model.ParseMIDI([]byte{0x5f}) {
		t.Fatal("expected DCA 1 fader change")
	}
	if model.faders["dca1"] != 95 {
		t.Fatalf("dca1 = %d", model.faders["dca1"])
	}
	if !model.ParseMIDI([]byte{0xb1, 0x48, 0x7f, 0xb2, 0x40, 0x20}) {
		t.Fatal("expected mute and pan changes")
	}
	if !model.mutes["dca1"] {
		t.Fatal("dca1 should be muted")
	}
	if model.pans["matrix1"] != 32 {
		t.Fatalf("matrix1 pan = %d", model.pans["matrix1"])
	}
	if model.ParseMIDI([]byte{0xf0, 0x00, 0x20, 0x32, 0x32, 0xf7}) {
		t.Fatal("SysEx should not change mixer state")
	}
	if !model.ParseMIDI([]byte{0xb0, 0x49, 0x40, 0x4a, 0x50}) {
		t.Fatal("expected DCA 2 and 3 fader changes")
	}
	if model.faders["dca2"] != 64 || model.faders["dca3"] != 80 {
		t.Fatalf("dca2 = %d dca3 = %d", model.faders["dca2"], model.faders["dca3"])
	}
}

func TestX32RejectsUnknownTarget(t *testing.T) {
	model := newX32Model()
	value := 1
	if _, err := model.Command(WsMessage{Command: "fader", Target: "nope", Value: &value}, 1); err == nil {
		t.Fatal("unknown target should fail")
	}
	if _, err := model.Command(WsMessage{Command: "fader", Target: "channel", Number: 33, Value: &value}, 1); err == nil {
		t.Fatal("out of range channel should fail")
	}
}
