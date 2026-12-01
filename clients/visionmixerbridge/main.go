package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const version = "0.2.0"

type Bridge struct {
	store     *ModelStore
	model     Model
	transport Transport
	channel   byte
	clients   map[*websocket.Conn]struct{}
	mu        sync.Mutex
}

func newBridge(transport Transport, channel int, model Model) *Bridge {
	if channel < 1 || channel > 16 {
		channel = 1
	}
	return &Bridge{
		store:     newModelStore(model),
		model:     model,
		transport: transport,
		channel:   byte(channel),
		clients:   make(map[*websocket.Conn]struct{}),
	}
}

func (b *Bridge) writeMIDI(data []byte) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	_, err := b.transport.Write(data)
	return err
}

func (b *Bridge) broadcast(payload []byte) {
	b.mu.Lock()
	clients := make([]*websocket.Conn, 0, len(b.clients))
	for client := range b.clients {
		clients = append(clients, client)
	}
	b.mu.Unlock()
	for _, client := range clients {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		err := client.Write(ctx, websocket.MessageText, payload)
		cancel()
		if err != nil {
			_ = client.Close(websocket.StatusGoingAway, "write failed")
		}
	}
}

func (b *Bridge) readTransport() {
	buffer := make([]byte, 1024)
	for {
		count, err := b.transport.Read(buffer)
		if err != nil {
			log.Printf("MIDI transport stopped: %v", err)
			return
		}
		if count == 0 {
			continue
		}
		state, changed := b.store.applyMIDI(buffer[:count])
		if changed {
			b.broadcast(stateJSON(state))
		}
	}
}

func writeJSON(ctx context.Context, conn *websocket.Conn, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return conn.Write(ctx, websocket.MessageText, data)
}

func (b *Bridge) handleWS(w http.ResponseWriter, r *http.Request, token string) {
	if token != "" && r.URL.Query().Get("token") != token {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		return
	}
	defer conn.Close(websocket.StatusNormalClosure, "")
	b.mu.Lock()
	b.clients[conn] = struct{}{}
	b.mu.Unlock()
	defer func() {
		b.mu.Lock()
		delete(b.clients, conn)
		b.mu.Unlock()
	}()

	ctx := r.Context()
	_ = writeJSON(ctx, conn, map[string]any{
		"type":             "hello",
		"version":          version,
		"model":            b.model.Name(),
		"modelDescription": b.model.Description(),
		"commands":         b.model.Commands(),
		"midiSource":       b.transport.Description(),
		"midiChannel":      b.channel,
	})
	_ = writeJSON(ctx, conn, StateMessage{Type: "state", State: b.store.snapshot()})

	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var message WsMessage
		if err := json.Unmarshal(data, &message); err != nil {
			_ = writeJSON(ctx, conn, ErrorMessage{Type: "error", Error: "invalid JSON"})
			continue
		}
		if message.Type != "command" {
			_ = writeJSON(ctx, conn, ErrorMessage{Type: "error", ID: message.ID, Error: "message type must be command"})
			continue
		}
		out, state, err := b.store.applyCommand(message, b.channel)
		if err != nil {
			_ = writeJSON(ctx, conn, ErrorMessage{Type: "error", ID: message.ID, Error: err.Error()})
			continue
		}
		if len(out) > 0 {
			if err := b.writeMIDI(out); err != nil {
				_ = writeJSON(ctx, conn, ErrorMessage{Type: "error", ID: message.ID, Error: err.Error()})
				continue
			}
		}
		_ = writeJSON(ctx, conn, AckMessage{Type: "ack", ID: message.ID})
		b.broadcast(stateJSON(state))
	}
}

func (b *Bridge) health(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":               true,
		"version":          version,
		"model":            b.model.Name(),
		"modelDescription": b.model.Description(),
		"midiSource":       b.transport.Description(),
		"midiChannel":      b.channel,
		"state":            b.store.snapshot(),
	})
}

func main() {
	listen := flag.String("listen", "0.0.0.0:9123", "HTTP/WebSocket listen address")
	midi := flag.String("midi", "auto", "auto, /dev/snd/midiC*D*, tcp://host:port or serial:<device>")
	baud := flag.Int("baud", 31250, "serial MIDI baud rate")
	channel := flag.Int("channel", 1, "MIDI channel 1-16")
	modelName := flag.String("model", "v1hd", "vision mixer model (v1hd)")
	token := flag.String("token", envOr("VISIONMIXER_TOKEN", envOr("V1HD_TOKEN", "")), "optional WebSocket token")
	list := flag.Bool("list", false, "list raw MIDI devices and exit")
	listModels := flag.Bool("list-models", false, "list supported vision mixer models and exit")
	flag.Parse()

	if *listModels {
		for _, name := range availableModels() {
			fmt.Println(name)
		}
		return
	}
	if *list {
		devices := rawMIDIDevices()
		if len(devices) == 0 {
			fmt.Println("No /dev/snd/midi* devices found")
			return
		}
		for _, device := range devices {
			fmt.Println(device)
		}
		return
	}

	model, err := newModel(*modelName)
	if err != nil {
		log.Fatal(err)
	}
	transport, err := openTransport(*midi, *baud)
	if err != nil {
		log.Fatal(err)
	}
	defer transport.Close()
	bridge := newBridge(transport, *channel, model)
	go bridge.readTransport()

	mux := http.NewServeMux()
	mux.HandleFunc("/health", bridge.health)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/ws" {
			bridge.handleWS(w, r, strings.TrimSpace(*token))
			return
		}
		fmt.Fprintf(w, "Vision Mixer Bridge %s\nModel: %s\nMIDI: %s\nWebSocket: /ws\n", version, model.Description(), transport.Description())
	})
	log.Printf("Vision Mixer Bridge %s listening on %s (model: %s, MIDI: %s)", version, *listen, model.Description(), transport.Description())
	log.Fatal(http.ListenAndServe(*listen, mux))
}
