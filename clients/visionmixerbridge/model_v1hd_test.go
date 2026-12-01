package main

import (
	"bytes"
	"testing"
)

func TestRegisteredModels(t *testing.T) {
	model, err := newModel("v1hd")
	if err != nil {
		t.Fatal(err)
	}
	if model.Name() != "v1hd" {
		t.Fatalf("model name = %q", model.Name())
	}
	if len(availableModels()) == 0 {
		t.Fatal("no models registered")
	}
	if _, err := newModel("not-a-mixer"); err == nil {
		t.Fatal("unknown model should fail")
	}
}

func TestInputCommands(t *testing.T) {
	model := &V1HDModel{}
	out, err := model.Command(WsMessage{Command: "input", Bank: "A", Input: 3}, 1)
	if err != nil {
		t.Fatal(err)
	}
	want := []byte{0xb0, 0x00, 0x00, 0xb0, 0x20, 0x00, 0xc0, 0x02}
	if !bytes.Equal(out, want) {
		t.Fatalf("input A got %v want %v", out, want)
	}
	if model.inputA != 3 {
		t.Fatalf("inputA = %d", model.inputA)
	}

	out, err = model.Command(WsMessage{Command: "input", Bank: "B", Input: 1}, 1)
	if err != nil {
		t.Fatal(err)
	}
	want = []byte{0xb0, 0x00, 0x01, 0xb0, 0x20, 0x00, 0xc0, 0x00}
	if !bytes.Equal(out, want) {
		t.Fatalf("input B got %v want %v", out, want)
	}
	if model.inputB != 1 {
		t.Fatalf("inputB = %d", model.inputB)
	}
}

func TestTransformerFaderAndFade(t *testing.T) {
	model := &V1HDModel{}
	active := true
	out, err := model.Command(WsMessage{Command: "transformer", Bank: "B", Active: &active}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(out, []byte{0xb0, 0x15, 0x7f}) {
		t.Fatalf("transformer B got %v", out)
	}
	value := 64
	out, err = model.Command(WsMessage{Command: "fader", Value: &value}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(out, []byte{0xb0, 0x11, 0x40}) {
		t.Fatalf("fader got %v", out)
	}
	out, err = model.Command(WsMessage{Command: "outputFade", Value: &value}, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(out, []byte{0xb0, 0x19, 0x40}) {
		t.Fatalf("output fade got %v", out)
	}
}

func TestParsesIncomingMIDI(t *testing.T) {
	model := &V1HDModel{}
	if !model.ParseMIDI([]byte{0xb0, 0x00, 0x00, 0xb0, 0x20, 0x00, 0xc0, 0x02}) {
		t.Fatal("expected input change")
	}
	if model.inputA != 3 {
		t.Fatalf("inputA = %d", model.inputA)
	}
	if !model.ParseMIDI([]byte{0xb0, 0x11, 0x40, 0xb0, 0x14, 0x7f, 0xb0, 0x19, 0x00}) {
		t.Fatal("expected CC changes")
	}
	if model.fader != 64 || !model.transformerA || model.outputFade != 0 {
		t.Fatalf("unexpected state: %+v", model.Snapshot())
	}
}
