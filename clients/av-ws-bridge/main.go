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

const version = "0.8.0"

type Bridge struct {
	id              string
	store           *ModelStore
	model           Model
	connectMu       sync.Mutex
	transportMu     sync.Mutex
	transport       Transport
	generation      int
	connected       bool
	lastError       string
	lastConnectedAt string
	lastLoggedError string
	config          DeviceConfig
	reconnect       time.Duration
	stopCh          chan struct{}
	stopOnce        sync.Once
	channel         byte
	clients         map[*websocket.Conn]string
	mu              sync.Mutex
	firmwareMu      sync.Mutex
	firmware        FirmwareStatus
	debug           bool
}

func newBridge(id string, transport Transport, channel int, model Model) *Bridge {
	if channel < 1 || channel > 16 {
		channel = 1
	}
	id = strings.TrimSpace(id)
	if id == "" {
		id = "default"
	}
	bridge := &Bridge{
		id:         id,
		store:      newModelStore(model),
		model:      model,
		transport:  transport,
		generation: 1,
		connected:  transport != nil,
		channel:    byte(channel),
		clients:    make(map[*websocket.Conn]string),
		stopCh:     make(chan struct{}),
		config: DeviceConfig{
			ID:      id,
			Model:   model.Name(),
			Channel: channel,
			Baud:    31250,
		},
	}
	if transport != nil {
		bridge.config.MIDI = transport.Description()
	}
	return bridge
}

func newConfiguredBridge(config DeviceConfig, model Model, reconnect time.Duration) *Bridge {
	bridge := newBridge(config.ID, nil, config.Channel, model)
	bridge.config = config
	bridge.reconnect = reconnect
	return bridge
}

func (b *Bridge) start() {
	if b.reconnect <= 0 {
		return
	}
	go b.reconnectLoop()
}

func (b *Bridge) stop() {
	b.stopOnce.Do(func() {
		close(b.stopCh)
	})
	b.transportMu.Lock()
	b.generation++
	transport := b.transport
	b.transport = nil
	b.connected = false
	b.transportMu.Unlock()
	if transport != nil {
		_ = transport.Close()
	}
}

func (b *Bridge) isConnected() bool {
	b.transportMu.Lock()
	defer b.transportMu.Unlock()
	return b.connected && b.transport != nil
}

func (b *Bridge) deviceConfig() DeviceConfig {
	b.transportMu.Lock()
	defer b.transportMu.Unlock()
	return b.config
}

func (b *Bridge) connectionStatus() (bool, string, string) {
	b.transportMu.Lock()
	defer b.transportMu.Unlock()
	return b.connected && b.transport != nil, b.lastError, b.lastConnectedAt
}

func (b *Bridge) debugf(format string, args ...any) {
	if !b.debug {
		return
	}
	values := append([]any{b.id}, args...)
	log.Printf("debug[%s] "+format, values...)
}

func (b *Bridge) transportDescription() string {
	b.transportMu.Lock()
	defer b.transportMu.Unlock()
	if b.transport != nil {
		return b.transport.Description()
	}
	if strings.TrimSpace(b.config.MIDI) != "" {
		return b.config.MIDI
	}
	return "disconnected"
}

func (b *Bridge) connectTransport(spec string, baud int) error {
	if b.firmwareRunning() {
		return errors.New("cannot change the MIDI device during a firmware update")
	}
	b.connectMu.Lock()
	defer b.connectMu.Unlock()

	spec = strings.TrimSpace(spec)
	b.transportMu.Lock()
	if spec == "" {
		spec = b.config.MIDI
	}
	if baud <= 0 {
		baud = b.config.Baud
	}
	if b.connected && b.transport != nil && spec == b.config.MIDI {
		b.transportMu.Unlock()
		return nil
	}
	b.transportMu.Unlock()

	transport, err := openTransport(spec, baud)
	if err != nil {
		b.transportMu.Lock()
		b.lastError = err.Error()
		b.transportMu.Unlock()
		return err
	}

	b.transportMu.Lock()
	old := b.transport
	b.transport = transport
	b.generation++
	generation := b.generation
	b.connected = true
	b.lastError = ""
	b.lastConnectedAt = time.Now().UTC().Format(time.RFC3339)
	b.lastLoggedError = ""
	b.config.MIDI = spec
	if baud > 0 {
		b.config.Baud = baud
	}
	b.transportMu.Unlock()
	if old != nil {
		_ = old.Close()
	}
	go b.readTransport(transport, generation)
	b.broadcast(stateJSON(b.store.snapshot()))
	b.broadcastConnection()
	log.Printf("device %s connected: %s", b.id, transport.Description())
	return nil
}

func (b *Bridge) reconnectLoop() {
	for {
		config := b.deviceConfig()
		if !b.isConnected() && !b.firmwareRunning() {
			if err := b.connectTransport(config.MIDI, config.Baud); err != nil {
				b.logReconnectError(err)
			}
		}
		select {
		case <-b.stopCh:
			return
		case <-time.After(b.reconnect):
		}
	}
}

func (b *Bridge) logReconnectError(err error) {
	b.transportMu.Lock()
	changed := b.lastLoggedError != err.Error()
	if changed {
		b.lastLoggedError = err.Error()
	}
	b.transportMu.Unlock()
	if changed {
		log.Printf("device %s waiting for MIDI %s: %v", b.id, b.transportDescription(), err)
	}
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
	if b.transport == nil || !b.connected {
		return errors.New("device is not connected")
	}
	b.debugf("TX % X", data)
	_, err := b.transport.Write(data)
	return err
}

func (b *Bridge) broadcastConnection() {
	connected, lastError, _ := b.connectionStatus()
	payload, err := json.Marshal(map[string]any{
		"type":      "connection",
		"device":    b.id,
		"connected": connected,
		"error":     lastError,
	})
	if err == nil {
		b.broadcast(payload)
	}
}

func (b *Bridge) broadcastMidiEvents(events []MidiEvent) {
	b.debugf("broadcast MIDI events: %d", len(events))
	payload, err := json.Marshal(map[string]any{
		"type":   "midi",
		"device": b.id,
		"events": events,
	})
	if err == nil {
		b.broadcast(payload)
	}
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
			if current {
				b.connected = false
				b.lastError = err.Error()
				if b.transport == transport {
					b.transport = nil
				}
				b.generation++
			}
			b.transportMu.Unlock()
			if current {
				_ = transport.Close()
				log.Printf("device %s disconnected: %v", b.id, err)
				b.broadcastConnection()
			}
			return
		}
		if count == 0 {
			continue
		}
		b.debugf("RX % X", buffer[:count])
		state, changed, events := b.store.applyMIDI(buffer[:count])
		for _, event := range events {
			b.debugf("event %s", formatMidiEvent(event))
		}
		if len(events) > 0 {
			b.broadcastMidiEvents(events)
		}
		if changed {
			b.debugf("state changed")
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
	b.debugf("WS client connected: %s", r.RemoteAddr)
	b.mu.Lock()
	b.clients[conn] = r.RemoteAddr
	b.mu.Unlock()
	defer func() {
		b.mu.Lock()
		delete(b.clients, conn)
		b.mu.Unlock()
		b.debugf("WS client disconnected: %s", r.RemoteAddr)
	}()

	ctx := r.Context()
	_ = writeJSON(ctx, conn, map[string]any{
		"type":             "hello",
		"device":           b.id,
		"connected":        b.isConnected(),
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
		if !b.isConnected() {
			_ = writeJSON(ctx, conn, ErrorMessage{Type: "error", ID: message.ID, Error: "device is not connected"})
			continue
		}
		if b.firmwareRunning() {
			_ = writeJSON(ctx, conn, ErrorMessage{Type: "error", ID: message.ID, Error: "firmware update in progress"})
			continue
		}
		b.debugf("WS command %s id=%s", message.Command, message.ID)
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
	connected, lastError, lastConnectedAt := b.connectionStatus()
	return map[string]any{
		"ok":               true,
		"device":           b.id,
		"version":          version,
		"model":            b.model.Name(),
		"modelDescription": b.model.Description(),
		"connected":        connected,
		"lastError":        lastError,
		"lastConnectedAt":  lastConnectedAt,
		"reconnectSeconds": int(b.reconnect.Seconds()),
		"midiSource":       b.transportDescription(),
		"midiChannel":      b.channel,
		"clients":          b.clientCount(),
		"config":           b.deviceConfig(),
		"state":            b.store.snapshot(),
		"firmware":         b.firmwareStatus(),
	}
}

func main() {
	listen := flag.String("listen", "0.0.0.0:9123", "HTTP/WebSocket listen address")
	midi := flag.String("midi", "auto", "auto, pipewire[:source], /dev/snd/by-id/..., /dev/snd/midiC*D*, tcp://host:port or serial:<device>")
	baud := flag.Int("baud", 31250, "serial MIDI baud rate")
	channel := flag.Int("channel", 1, "MIDI channel 1-16 for V-1HD models")
	modelName := flag.String("model", "v1hd", "device model (v1hd, x32 or generic)")
	devicesFlag := deviceFlags{}
	flag.Var(&devicesFlag, "device", "device path or id=...,model=...,midi=... (repeatable; bare paths use -model)")
	configFile := flag.String("config", "", "config file (default ~/.config/AV-WS-Bridge/config.json)")
	token := flag.String("token", envOr("VISIONMIXER_TOKEN", envOr("V1HD_TOKEN", "")), "optional WebSocket and firmware token")
	trayEnabled := flag.Bool("tray", true, "show a system tray icon when a desktop session is available")
	debug := flag.Bool("debug", false, "log MIDI traffic, commands and bridge events")
	firmwareFile := flag.String("firmware", "", "send a .syx or .mid firmware file and exit")
	firmwareDevice := flag.String("firmware-device", "", "device id for -firmware (default first device)")
	list := flag.Bool("list", false, "list raw MIDI devices and exit")
	listModels := flag.Bool("list-models", false, "list supported device models and exit")
	flag.Parse()

	setFlags := make(map[string]bool)
	flag.Visit(func(option *flag.Flag) {
		setFlags[option.Name] = true
	})

	if *listModels {
		for _, name := range availableModels() {
			fmt.Println(name)
		}
		return
	}
	if *list {
		devices := discoverDevices()
		if len(devices) == 0 {
			fmt.Println("No MIDI devices found")
			return
		}
		for _, device := range devices {
			fmt.Printf("%s\t%s\n", device.Spec, device.Label)
		}
		return
	}

	deviceMode := len(devicesFlag) > 0 || setFlags["model"] || setFlags["midi"] || setFlags["channel"]
	useConfig := !deviceMode

	configPath := strings.TrimSpace(*configFile)
	explicitConfig := setFlags["config"] && configPath != ""
	if configPath == "" {
		configPath = defaultConfigPath()
	}

	var config Config
	if useConfig {
		if configPath == "" {
			log.Print("could not determine user config directory; using built-in defaults")
			config = defaultConfig()
			useConfig = false
		} else {
			var err error
			config, err = loadOrCreateConfig(configPath, explicitConfig)
			if err != nil {
				log.Fatal(err)
			}
			log.Printf("using config %s", configPath)
		}
	} else {
		config = defaultConfig()
		configPath = ""
	}

	finalListen := *listen
	finalToken := strings.TrimSpace(*token)
	finalTray := *trayEnabled
	finalBaud := *baud
	reconnectSeconds := 3
	if useConfig {
		if !setFlags["listen"] {
			finalListen = config.Listen
		}
		if !setFlags["token"] && finalToken == "" {
			finalToken = strings.TrimSpace(config.Token)
		}
		if !setFlags["tray"] {
			finalTray = config.trayEnabled()
		}
		if setFlags["baud"] {
			for index := range config.Devices {
				config.Devices[index].Baud = finalBaud
			}
		} else {
			finalBaud = config.Baud
		}
		reconnectSeconds = config.ReconnectSeconds
	}

	var configs []DeviceConfig
	if useConfig {
		configs = config.Devices
	} else {
		legacy := DeviceConfig{
			Model:   *modelName,
			MIDI:    *midi,
			Channel: *channel,
			Baud:    finalBaud,
		}
		var err error
		configs, err = deviceConfigs(devicesFlag, legacy, finalBaud)
		if err != nil {
			log.Fatal(err)
		}
	}
	if len(configs) == 0 {
		log.Fatal("no devices configured")
	}

	hub := newHub()
	hub.setDefault(configs[0].ID)
	if useConfig {
		hub.setConfig(configPath, config)
	}
	reconnect := time.Duration(reconnectSeconds) * time.Second
	for _, deviceConfig := range configs {
		model, err := newModel(deviceConfig.Model)
		if err != nil {
			log.Fatalf("device %s: %v", deviceConfig.ID, err)
		}
		bridge := newConfiguredBridge(deviceConfig, model, reconnect)
		bridge.debug = *debug
		hub.add(bridge)
		bridge.start()
		log.Printf("device %s configured: model=%s MIDI=%s", bridge.id, model.Description(), bridge.transportDescription())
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

	if finalTray {
		startTray(hub, finalBaud, finalListen, finalToken, configPath)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/health", hub.health)
	mux.HandleFunc("/devices", hub.devicesJSON)
	mux.HandleFunc("/firmware", func(w http.ResponseWriter, r *http.Request) {
		hub.handleFirmwarePage(w, r, finalToken)
	})
	mux.HandleFunc("/firmware/status", func(w http.ResponseWriter, r *http.Request) {
		hub.handleFirmwareStatus(w, r, finalToken)
	})
	mux.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		hub.handleWS(w, r, finalToken)
	})
	mux.HandleFunc("/ws/", func(w http.ResponseWriter, r *http.Request) {
		hub.handleWS(w, r, finalToken)
	})
	mux.HandleFunc("/", hub.index)
	log.Printf("AV-WS-Bridge %s listening on %s (%d device(s), default: %s)", version, finalListen, len(hub.all()), hub.defaultID)
	log.Fatal(http.ListenAndServe(finalListen, mux))
}
