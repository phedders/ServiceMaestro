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

const version = "0.4.0"

type Bridge struct {
	id          string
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

func newBridge(id string, transport Transport, channel int, model Model) *Bridge {
	if channel < 1 || channel > 16 {
		channel = 1
	}
	id = strings.TrimSpace(id)
	if id == "" {
		id = "default"
	}
	return &Bridge{
		id:         id,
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
		"device":           b.id,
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

func (b *Bridge) healthData() map[string]any {
	return map[string]any{
		"ok":               true,
		"device":           b.id,
		"version":          version,
		"model":            b.model.Name(),
		"modelDescription": b.model.Description(),
		"midiSource":       b.transportDescription(),
		"midiChannel":      b.channel,
		"clients":          b.clientCount(),
		"state":            b.store.snapshot(),
		"firmware":         b.firmwareStatus(),
	}
}

func main() {
	listen := flag.String("listen", "0.0.0.0:9123", "HTTP/WebSocket listen address")
	midi := flag.String("midi", "auto", "auto, /dev/snd/midiC*D*, tcp://host:port or serial:<device>")
	baud := flag.Int("baud", 31250, "serial MIDI baud rate")
	channel := flag.Int("channel", 1, "MIDI channel 1-16 for V-1HD models")
	modelName := flag.String("model", "v1hd", "device model (v1hd or x32)")
	devicesFlag := deviceFlags{}
	flag.Var(&devicesFlag, "device", "device config: id=...,model=...,midi=...,channel=...,baud=... (repeatable)")
	token := flag.String("token", envOr("VISIONMIXER_TOKEN", envOr("V1HD_TOKEN", "")), "optional WebSocket and firmware token")
	trayEnabled := flag.Bool("tray", true, "show a system tray icon when a desktop session is available")
	firmwareFile := flag.String("firmware", "", "send a .syx or .mid firmware file and exit")
	firmwareDevice := flag.String("firmware-device", "", "device id for -firmware (default first device)")
	list := flag.Bool("list", false, "list raw MIDI devices and exit")
	listModels := flag.Bool("list-models", false, "list supported device models and exit")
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

	legacy := DeviceConfig{
		Model:   *modelName,
		MIDI:    *midi,
		Channel: *channel,
		Baud:    *baud,
	}
	configs, err := deviceConfigs(devicesFlag, legacy, *baud)
	if err != nil {
		log.Fatal(err)
	}

	hub := newHub()
	hub.setDefault(configs[0].ID)
	for _, config := range configs {
		model, err := newModel(config.Model)
		if err != nil {
			log.Fatalf("device %s: %v", config.ID, err)
		}
		transport, err := openTransport(config.MIDI, config.Baud)
		if err != nil {
			log.Printf("device %s unavailable: %v", config.ID, err)
			continue
		}
		bridge := newBridge(config.ID, transport, config.Channel, model)
		hub.add(bridge)
		go bridge.readTransport(transport, 1)
		log.Printf("device %s: model=%s MIDI=%s", bridge.id, model.Description(), bridge.transportDescription())
	}
	if len(hub.all()) == 0 {
		log.Fatal("no devices could be opened")
	}
	defer hub.close()

	if strings.TrimSpace(*firmwareFile) != "" {
		id := strings.TrimSpace(*firmwareDevice)
		if id == "" {
			id = hub.defaultID
		}
		bridge := hub.get(id)
		if bridge == nil {
			log.Fatalf("unknown firmware device %q", id)
		}
		if err := bridge.sendFirmwareFile(strings.TrimSpace(*firmwareFile)); err != nil {
			log.Fatal(err)
		}
		log.Printf("firmware update sent to %s from %s", id, *firmwareFile)
		return
	}

	if *trayEnabled {
		startTray(hub, *baud, *listen, bridgeToken)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/health", hub.health)
	mux.HandleFunc("/devices", hub.devicesJSON)
	mux.HandleFunc("/firmware", func(w http.ResponseWriter, r *http.Request) {
		hub.handleFirmwarePage(w, r, bridgeToken)
	})
	mux.HandleFunc("/firmware/status", func(w http.ResponseWriter, r *http.Request) {
		hub.handleFirmwareStatus(w, r, bridgeToken)
	})
	mux.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		hub.handleWS(w, r, bridgeToken)
	})
	mux.HandleFunc("/ws/", func(w http.ResponseWriter, r *http.Request) {
		hub.handleWS(w, r, bridgeToken)
	})
	mux.HandleFunc("/", hub.index)
	log.Printf("AV-WS-Bridge %s listening on %s (%d device(s), default: %s)", version, *listen, len(hub.all()), hub.defaultID)
	log.Fatal(http.ListenAndServe(*listen, mux))
}
