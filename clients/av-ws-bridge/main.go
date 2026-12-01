package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const version = "0.3.0"

type Bridge struct {
	store       *ModelStore
	model       Model
	transportMu sync.Mutex
	transport   Transport
	generation  int
	channel     byte
	clients     map[*websocket.Conn]string
	mu          sync.Mutex
	firmwareMu  sync.Mutex
	firmware    FirmwareStatus
}

func newBridge(transport Transport, channel int, model Model) *Bridge {
	if channel < 1 || channel > 16 {
		channel = 1
	}
	return &Bridge{
		store:      newModelStore(model),
		model:      model,
		transport:  transport,
		generation: 1,
		channel:    byte(channel),
		clients:    make(map[*websocket.Conn]string),
	}
}

func (b *Bridge) transportDescription() string {
	b.transportMu.Lock()
	defer b.transportMu.Unlock()
	return b.transport.Description()
}

func (b *Bridge) connectTransport(spec string, baud int) error {
	if b.firmwareRunning() {
		return errors.New("cannot change the MIDI device during a firmware update")
	}
	transport, err := openTransport(spec, baud)
	if err != nil {
		return err
	}
	b.transportMu.Lock()
	old := b.transport
	b.transport = transport
	b.generation++
	generation := b.generation
	b.transportMu.Unlock()
	if old != nil {
		_ = old.Close()
	}
	go b.readTransport(transport, generation)
	b.broadcast(stateJSON(b.store.snapshot()))
	return nil
}

func (b *Bridge) clientAddresses() []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	addresses := make([]string, 0, len(b.clients))
	for _, address := range b.clients {
		addresses = append(addresses, address)
	}
	sort.Strings(addresses)
	return addresses
}

func (b *Bridge) clientCount() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.clients)
}

func (b *Bridge) writeMIDI(data []byte) error {
	b.transportMu.Lock()
	defer b.transportMu.Unlock()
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

func (b *Bridge) readTransport(transport Transport, generation int) {
	buffer := make([]byte, 1024)
	for {
		count, err := transport.Read(buffer)
		if err != nil {
			b.transportMu.Lock()
			current := b.generation == generation
			b.transportMu.Unlock()
			if current {
				log.Printf("MIDI transport stopped: %v", err)
			}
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
	b.clients[conn] = r.RemoteAddr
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
		"midiSource":       b.transportDescription(),
		"midiChannel":      b.channel,
	})
	_ = writeJSON(ctx, conn, StateMessage{Type: "state", State: b.store.snapshot()})
	_ = writeJSON(ctx, conn, map[string]any{"type": "firmware", "firmware": b.firmwareStatus()})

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
		if b.firmwareRunning() {
			_ = writeJSON(ctx, conn, ErrorMessage{Type: "error", ID: message.ID, Error: "firmware update in progress"})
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
		"midiSource":       b.transportDescription(),
		"midiChannel":      b.channel,
		"state":            b.store.snapshot(),
		"firmware":         b.firmwareStatus(),
	})
}

func main() {
	listen := flag.String("listen", "0.0.0.0:9123", "HTTP/WebSocket listen address")
	midi := flag.String("midi", "auto", "auto, /dev/snd/midiC*D*, tcp://host:port or serial:<device>")
	baud := flag.Int("baud", 31250, "serial MIDI baud rate")
	channel := flag.Int("channel", 1, "MIDI channel 1-16 for V-1HD models")
	modelName := flag.String("model", "v1hd", "device model (v1hd or x32)")
	token := flag.String("token", envOr("VISIONMIXER_TOKEN", envOr("V1HD_TOKEN", "")), "optional WebSocket and firmware token")
	trayEnabled := flag.Bool("tray", true, "show a system tray icon when a desktop session is available")
	firmwareFile := flag.String("firmware", "", "send a .syx or .mid firmware file and exit")
	list := flag.Bool("list", false, "list raw MIDI devices and exit")
	listModels := flag.Bool("list-models", false, "list supported vision mixer models and exit")
	flag.Parse()
	bridgeToken := strings.TrimSpace(*token)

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
	if strings.TrimSpace(*firmwareFile) != "" {
		if err := bridge.sendFirmwareFile(strings.TrimSpace(*firmwareFile)); err != nil {
			log.Fatal(err)
		}
		log.Printf("firmware update sent from %s", *firmwareFile)
		return
	}
	go bridge.readTransport(transport, 1)
	if *trayEnabled {
		startTray(bridge, model, *channel, *baud, *listen, bridgeToken)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/health", bridge.health)
	mux.HandleFunc("/firmware", func(w http.ResponseWriter, r *http.Request) {
		bridge.handleFirmwarePage(w, r, bridgeToken)
	})
	mux.HandleFunc("/firmware/status", func(w http.ResponseWriter, r *http.Request) {
		bridge.handleFirmwareStatus(w, r, bridgeToken)
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/ws" {
			bridge.handleWS(w, r, bridgeToken)
			return
		}
		fmt.Fprintf(w, "AV-WS-Bridge %s\nModel: %s\nMIDI: %s\nWebSocket: /ws\nFirmware: /firmware\n", version, model.Description(), bridge.transportDescription())
	})
	log.Printf("AV-WS-Bridge %s listening on %s (model: %s, MIDI: %s)", version, *listen, model.Description(), bridge.transportDescription())
	log.Fatal(http.ListenAndServe(*listen, mux))
}
