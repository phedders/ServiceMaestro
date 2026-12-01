package main

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"
	"sync"
)

type WsMessage struct {
	Type    string `json:"type"`
	ID      string `json:"id,omitempty"`
	Command string `json:"command,omitempty"`
	Bank    string `json:"bank,omitempty"`
	Input   int    `json:"input,omitempty"`
	Target  string `json:"target,omitempty"`
	Number  int    `json:"number,omitempty"`
	Active  *bool  `json:"active,omitempty"`
	Value   *int   `json:"value,omitempty"`
	Bytes   []int  `json:"bytes,omitempty"`
}

type StateMessage struct {
	Type  string         `json:"type"`
	State map[string]any `json:"state"`
}

type AckMessage struct {
	Type string `json:"type"`
	ID   string `json:"id,omitempty"`
}

type MidiEvent struct {
	Sequence  uint64   `json:"sequence"`
	Type      string   `json:"type"`
	Channel   int      `json:"channel,omitempty"`
	Status    int      `json:"status"`
	Number    int      `json:"number,omitempty"`
	Value     int      `json:"value,omitempty"`
	Data      []int    `json:"data,omitempty"`
	Raw       []int    `json:"raw,omitempty"`
	Chord     []string `json:"chord,omitempty"`
	ChordName string   `json:"chordName,omitempty"`
	Timestamp string   `json:"timestamp"`
}

type MidiEventSource interface {
	TakeMidiEvents() []MidiEvent
}

type ErrorMessage struct {
	Type  string `json:"type"`
	ID    string `json:"id,omitempty"`
	Error string `json:"error"`
}

type Model interface {
	Name() string
	Description() string
	Commands() []string
	Snapshot() map[string]any
	Command(message WsMessage, channel byte) ([]byte, error)
	ParseMIDI(data []byte) (changed bool)
}

type ModelFactory func() Model

var modelFactories = map[string]ModelFactory{}

func registerModel(name string, factory ModelFactory) {
	modelFactories[strings.ToLower(strings.TrimSpace(name))] = factory
}

func availableModels() []string {
	names := make([]string, 0, len(modelFactories))
	for name := range modelFactories {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

func newModel(name string) (Model, error) {
	key := strings.ToLower(strings.TrimSpace(name))
	if key == "chocolate" {
		key = "generic"
	}
	factory, ok := modelFactories[key]
	if !ok {
		return nil, fmt.Errorf("unknown vision mixer model %q; available models: %s", name, strings.Join(availableModels(), ", "))
	}
	return factory(), nil
}

type ModelStore struct {
	mu    sync.RWMutex
	model Model
}

func newModelStore(model Model) *ModelStore {
	return &ModelStore{model: model}
}

func (s *ModelStore) snapshot() map[string]any {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.model.Snapshot()
}

func (s *ModelStore) applyMIDI(data []byte) (map[string]any, bool, []MidiEvent) {
	s.mu.Lock()
	defer s.mu.Unlock()
	changed := s.model.ParseMIDI(data)
	var events []MidiEvent
	if source, ok := s.model.(MidiEventSource); ok {
		events = source.TakeMidiEvents()
	}
	return s.model.Snapshot(), changed, events
}

func (s *ModelStore) applyCommand(message WsMessage, channel byte) ([]byte, map[string]any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out, err := s.model.Command(message, channel)
	if err != nil {
		return nil, s.model.Snapshot(), err
	}
	return out, s.model.Snapshot(), nil
}

func stateJSON(state map[string]any) []byte {
	data, _ := json.Marshal(StateMessage{Type: "state", State: state})
	return data
}

func envOr(name, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(name)); value != "" {
		return value
	}
	return fallback
}

func formatMidiEvent(event MidiEvent) string {
	parts := []string{event.Type}
	if event.Channel != 0 {
		parts = append(parts, fmt.Sprintf("ch=%d", event.Channel))
	}
	if event.Number != 0 || event.Type == "noteOn" || event.Type == "noteOff" {
		parts = append(parts, fmt.Sprintf("number=%d", event.Number))
	}
	if event.Value != 0 || event.Type == "noteOn" || event.Type == "noteOff" ||
		event.Type == "controlChange" || event.Type == "pitchBend" ||
		event.Type == "channelPressure" || event.Type == "polyAftertouch" {
		parts = append(parts, fmt.Sprintf("value=%d", event.Value))
	}
	if event.ChordName != "" {
		parts = append(parts, "chord="+event.ChordName)
	}
	if len(event.Raw) > 0 {
		parts = append(parts, fmt.Sprintf("raw=% X", event.Raw))
	}
	return strings.Join(parts, " ")
}
