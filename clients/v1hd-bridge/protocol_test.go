package main

import (
	"bytes"
	"testing"
)

func TestInputCommands(t *testing.T) {
	var state State
	out, err := state.command(WsMessage{Command: "input", Bank: "A", Input: 3}, 1)
	if err != nil {
		t.Fatal(err)
	}
	want := []byte{0xb0, 0x00, 0x00, 0xb0, 0x20, 0x00, 0xc0, 0x02}
	if !bytes.Equal(out, want) {
		t.Fatalf("input A got %v want %v", out, want)
	}
	if state.InputA != 3 {
		t.Fatalf("state.InputA = %d", state.InputA)
	}

	out, err = state.command(WsMessage{Command: "input", Bank: "B", Input: 1}, 1)
	if err != nil {
		t.Fatal(err)
	}
	want = []byte{0xb0, 0x00, 0x01, 0xb0, 0x20, 0x00, 0xc0, 0x00}
	if !bytes.Equal(out, want) {
		t.Fatalf("input B got %v want %v", out, want)
	}
	if state.InputB != 1 {
		t.Fatalf("state.InputB = %d", state.InputB)
	}
}

func TestTransformerFaderAndFade(t *testing.T) {
	var state State
	active := true
	out, err := state.command(WsMessage{Command: "transformer", Bank: "B", Active: &active}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(out, []byte{0xb0, 0x15, 0x7f}) {
		t.Fatalf("transformer B got %v", out)
	}
	value := 64
	out, err = state.command(WsMessage{Command: "fader", Value: &value}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(out, []byte{0xb0, 0x11, 0x40}) {
		t.Fatalf("fader got %v", out)
	}
	out, err = state.command(WsMessage{Command: "outputFade", Value: &value}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(out, []byte{0xb0, 0x19, 0x40}) {
		t.Fatalf("output fade got %v", out)
	}
}

func TestParsesIncomingMIDI(t *testing.T) {
	var state State
	changed := 0
	state.handleMIDI([]byte{0xb0, 0x00, 0x00, 0xb0, 0x20, 0x00, 0xc0, 0x02}, func() { changed++ })
	if state.InputA != 3 || changed != 1 {
		t.Fatalf("input A state=%d changed=%d", state.InputA, changed)
	}
	state.handleMIDI([]byte{0xb0, 0x11, 0x40, 0xb0, 0x14, 0x7f, 0xb0, 0x19, 0x00}, func() { changed++ })
	if state.Fader != 64 || !state.TransformerA || state.OutputFade != 0 {
		t.Fatalf("unexpected state: %+v", state)
	}
	if changed != 4 {
		t.Fatalf("changed=%d want 4", changed)
	}
}
