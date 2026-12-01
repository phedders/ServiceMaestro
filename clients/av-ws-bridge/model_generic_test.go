package main

import (
	"testing"
)

func TestGenericForwardsMidiEvents(t *testing.T) {
	model := &GenericModel{}
	if model.ParseMIDI([]byte{0x90, 36, 127, 0xb0, 20, 64, 0xc0, 5, 0xe0, 0x00, 0x40}) {
		t.Fatal("controller should not report state changes")
	}
	events := model.TakeMidiEvents()
	if len(events) != 4 {
		t.Fatalf("events = %d: %+v", len(events), events)
	}
	if events[0].Type != "noteOn" || events[0].Channel != 1 ||
		events[0].Number == nil || *events[0].Number != 36 ||
		events[0].Value == nil || *events[0].Value != 127 {
		t.Fatalf("unexpected note event: %+v", events[0])
	}
	if events[1].Type != "controlChange" ||
		events[1].Number == nil || *events[1].Number != 20 ||
		events[1].Value == nil || *events[1].Value != 64 {
		t.Fatalf("unexpected CC event: %+v", events[1])
	}
	if events[2].Type != "programChange" || events[2].Number == nil || *events[2].Number != 5 {
		t.Fatalf("unexpected program event: %+v", events[2])
	}
	if events[2].Value != nil {
		t.Fatalf("program change should not have a value: %+v", events[2])
	}
	if events[3].Type != "pitchBend" || events[3].Value == nil || *events[3].Value != 8192 {
		t.Fatalf("unexpected pitch event: %+v", events[3])
	}
	if len(model.TakeMidiEvents()) != 0 {
		t.Fatal("events should drain")
	}
}

func TestGenericChordInPressOrder(t *testing.T) {
	model := &GenericModel{}
	model.ParseMIDI([]byte{
		0x90, 36, 127,
		0x90, 38, 127,
		0x90, 40, 127,
		0x80, 36, 0,
	})
	events := model.TakeMidiEvents()
	if len(events) != 5 {
		t.Fatalf("events = %d: %+v", len(events), events)
	}
	chord := events[4]
	if chord.Type != "chord" {
		t.Fatalf("last event = %+v", chord)
	}
	if chord.ChordName != "Note 36 (ch 1) + Note 38 (ch 1) + Note 40 (ch 1)" {
		t.Fatalf("chord name = %q", chord.ChordName)
	}
	if len(chord.Chord) != 3 || chord.Chord[0] != "note:1:36" || chord.Chord[2] != "note:1:40" {
		t.Fatalf("chord keys = %+v", chord.Chord)
	}

	// Releases after the first release must not create another chord.
	model.ParseMIDI([]byte{0x80, 38, 0, 0x80, 40, 0})
	if len(model.TakeMidiEvents()) != 2 {
		t.Fatal("unexpected extra chord")
	}
}

func TestGenericSingleButtonHasNoChord(t *testing.T) {
	model := &GenericModel{}
	model.ParseMIDI([]byte{0x90, 36, 127, 0x80, 36, 0})
	events := model.TakeMidiEvents()
	if len(events) != 2 {
		t.Fatalf("events = %+v", events)
	}
	for _, event := range events {
		if event.Type == "chord" {
			t.Fatal("single button should not create a chord")
		}
	}
}

func TestGenericControlChangeChord(t *testing.T) {
	model := &GenericModel{}
	model.ParseMIDI([]byte{
		0xb0, 20, 127,
		0xb0, 21, 127,
		0xb0, 20, 0,
	})
	events := model.TakeMidiEvents()
	if len(events) != 4 {
		t.Fatalf("events = %+v", events)
	}
	chord := events[3]
	if chord.ChordName != "CC 20 (ch 1) + CC 21 (ch 1)" {
		t.Fatalf("chord name = %q", chord.ChordName)
	}
}

func TestGenericChordUsesPressOrder(t *testing.T) {
	model := &GenericModel{}
	model.ParseMIDI([]byte{
		0x90, 40, 127,
		0x90, 36, 127,
		0x80, 40, 0,
	})
	events := model.TakeMidiEvents()
	chord := events[len(events)-1]
	if chord.ChordName != "Note 40 (ch 1) + Note 36 (ch 1)" {
		t.Fatalf("chord name = %q", chord.ChordName)
	}
}

func TestChocolateAliasUsesGenericModel(t *testing.T) {
	model, err := newModel("chocolate")
	if err != nil {
		t.Fatal(err)
	}
	if model.Name() != "generic" {
		t.Fatalf("alias model = %q", model.Name())
	}
	models := availableModels()
	for _, name := range models {
		if name == "chocolate" {
			t.Fatal("chocolate should be an alias, not a listed model")
		}
	}
	for _, name := range models {
		if name == "generic" {
			return
		}
	}
	t.Fatal("generic model is not registered")
}

func TestGenericPreservesZeroProgramChange(t *testing.T) {
	model := &GenericModel{}
	model.ParseMIDI([]byte{0xc0, 0x00})
	events := model.TakeMidiEvents()
	if len(events) != 1 {
		t.Fatalf("events = %+v", events)
	}
	if events[0].Type != "programChange" || events[0].Number == nil || *events[0].Number != 0 {
		t.Fatalf("program change zero = %+v", events[0])
	}
	if events[0].Value != nil {
		t.Fatalf("program change should not have a value: %+v", events[0])
	}
}
