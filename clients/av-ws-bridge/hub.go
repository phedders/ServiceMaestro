package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
)

type DeviceConfig struct {
	ID      string `json:"id"`
	Model   string `json:"model"`
	MIDI    string `json:"midi"`
	Channel int    `json:"channel"`
	Baud    int    `json:"baud"`
}

type deviceFlags []string

func (d *deviceFlags) String() string {
	return strings.Join(*d, "; ")
}

func (d *deviceFlags) Set(value string) error {
	*d = append(*d, value)
	return nil
}

func deviceIDFromSpec(spec, defaultModel string) string {
	value := strings.TrimSpace(spec)
	if value == "" || value == "auto" {
		return strings.ToLower(strings.TrimSpace(defaultModel))
	}
	if index := strings.Index(value, "://"); index >= 0 {
		value = value[index+3:]
	}
	value = strings.TrimPrefix(value, "serial:")
	value = strings.TrimRight(value, "/")
	base := filepath.Base(value)
	var builder strings.Builder
	for _, character := range base {
		if (character >= 'a' && character <= 'z') ||
			(character >= 'A' && character <= 'Z') ||
			(character >= '0' && character <= '9') ||
			character == '-' || character == '_' || character == '.' {
			builder.WriteRune(character)
		} else {
			builder.WriteRune('-')
		}
	}
	id := strings.Trim(builder.String(), "-_.")
	if id == "" || id == "." {
		id = strings.ToLower(strings.TrimSpace(defaultModel))
	}
	if len(id) > 80 {
		id = id[:80]
	}
	return id
}

func parseDeviceConfig(raw string, defaultBaud int, defaultModel string) (DeviceConfig, error) {
	raw = strings.TrimSpace(raw)
	config := DeviceConfig{
		MIDI:    "auto",
		Model:   strings.TrimSpace(defaultModel),
		Channel: 1,
		Baud:    defaultBaud,
	}
	// A bare -device value is a MIDI transport/path, using -model as its model.
	if raw != "" && !strings.Contains(raw, "=") {
		config.MIDI = raw
		if config.Model == "" {
			return config, fmt.Errorf("raw device path %q needs -model or an explicit model= option", raw)
		}
		config.ID = deviceIDFromSpec(raw, config.Model)
		return normaliseDeviceConfig(config, defaultBaud)
	}
	for _, field := range strings.Split(raw, ",") {
		field = strings.TrimSpace(field)
		if field == "" {
			continue
		}
		key, value, ok := strings.Cut(field, "=")
		if !ok {
			return config, fmt.Errorf("device option %q must use key=value or be a MIDI device path", field)
		}
		key = strings.ToLower(strings.TrimSpace(key))
		value = strings.TrimSpace(value)
		switch key {
		case "id", "name":
			config.ID = value
		case "model":
			config.Model = value
		case "midi":
			config.MIDI = value
		case "channel":
			channel, err := strconv.Atoi(value)
			if err != nil || channel < 1 || channel > 16 {
				return config, fmt.Errorf("device channel must be 1-16")
			}
			config.Channel = channel
		case "baud":
			baud, err := strconv.Atoi(value)
			if err != nil || baud <= 0 {
				return config, fmt.Errorf("device baud must be a positive integer")
			}
			config.Baud = baud
		default:
			return config, fmt.Errorf("unknown device option %q", key)
		}
	}
	if config.Model == "" {
		return config, fmt.Errorf("device option %q needs a model", raw)
	}
	if config.ID == "" && config.MIDI != "" && config.MIDI != "auto" {
		config.ID = deviceIDFromSpec(config.MIDI, config.Model)
	}
	return normaliseDeviceConfig(config, defaultBaud)
}

func normaliseDeviceConfig(config DeviceConfig, defaultBaud int) (DeviceConfig, error) {
	config.ID = strings.TrimSpace(config.ID)
	config.Model = strings.TrimSpace(config.Model)
	config.MIDI = strings.TrimSpace(config.MIDI)
	if config.Model == "" {
		return config, fmt.Errorf("device needs a model")
	}
	if config.MIDI == "" {
		config.MIDI = "auto"
	}
	if config.Channel == 0 {
		config.Channel = 1
	}
	if config.Channel < 1 || config.Channel > 16 {
		return config, fmt.Errorf("device %s channel must be 1-16", config.ID)
	}
	if config.Baud == 0 {
		config.Baud = defaultBaud
	}
	if config.Baud <= 0 {
		config.Baud = 31250
	}
	if config.ID == "" {
		if config.MIDI != "" && config.MIDI != "auto" {
			config.ID = deviceIDFromSpec(config.MIDI, config.Model)
		} else {
			config.ID = strings.ToLower(config.Model)
		}
	}
	if !validDeviceID(config.ID) {
		return config, fmt.Errorf("device id %q may only contain letters, numbers, dot, dash and underscore", config.ID)
	}
	return config, nil
}

func validDeviceID(id string) bool {
	if id == "" {
		return false
	}
	for _, character := range id {
		if (character >= 'a' && character <= 'z') ||
			(character >= 'A' && character <= 'Z') ||
			(character >= '0' && character <= '9') ||
			character == '-' || character == '_' || character == '.' {
			continue
		}
		return false
	}
	return true
}

func deviceConfigs(flags []string, legacy DeviceConfig, defaultBaud int) ([]DeviceConfig, error) {
	if len(flags) == 0 {
		legacy.ID = "default"
		return []DeviceConfig{legacy}, nil
	}
	configs := make([]DeviceConfig, 0, len(flags))
	seen := make(map[string]bool)
	for _, raw := range flags {
		config, err := parseDeviceConfig(raw, defaultBaud, legacy.Model)
		if err != nil {
			return nil, err
		}
		if seen[config.ID] {
			return nil, fmt.Errorf("duplicate device id %q", config.ID)
		}
		seen[config.ID] = true
		configs = append(configs, config)
	}
	return configs, nil
}

type Hub struct {
	mu         sync.RWMutex
	devices    map[string]*Bridge
	order      []string
	defaultID  string
	configPath string
	config     Config
}

func newHub() *Hub {
	return &Hub{devices: make(map[string]*Bridge)}
}

func (h *Hub) setDefault(id string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.defaultID = id
}

func (h *Hub) setConfig(path string, config Config) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.configPath = path
	h.config = config
}

func (h *Hub) configPathValue() string {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.configPath
}

func (h *Hub) saveConfig() error {
	h.mu.RLock()
	path := h.configPath
	config := h.config
	h.mu.RUnlock()
	if path == "" {
		return nil
	}
	config.Devices = make([]DeviceConfig, 0)
	for _, bridge := range h.all() {
		config.Devices = append(config.Devices, bridge.deviceConfig())
	}
	return saveConfigFile(path, config)
}

func (h *Hub) add(bridge *Bridge) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, exists := h.devices[bridge.id]; !exists {
		h.order = append(h.order, bridge.id)
	}
	h.devices[bridge.id] = bridge
	if h.defaultID == "" {
		h.defaultID = bridge.id
	}
}

func (h *Hub) get(id string) *Bridge {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.devices[id]
}

func (h *Hub) defaultDevice() *Bridge {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.devices[h.defaultID]
}

func (h *Hub) all() []*Bridge {
	h.mu.RLock()
	defer h.mu.RUnlock()
	devices := make([]*Bridge, 0, len(h.order))
	for _, id := range h.order {
		if bridge := h.devices[id]; bridge != nil {
			devices = append(devices, bridge)
		}
	}
	return devices
}

func (h *Hub) close() {
	for _, bridge := range h.all() {
		bridge.stop()
	}
}

func (h *Hub) deviceFromRequest(r *http.Request) (*Bridge, bool) {
	id := strings.TrimSpace(r.URL.Query().Get("device"))
	if id == "" {
		bridge := h.defaultDevice()
		return bridge, bridge != nil
	}
	bridge := h.get(id)
	return bridge, bridge != nil
}

func (h *Hub) handleWS(w http.ResponseWriter, r *http.Request, token string) {
	id := strings.TrimSpace(strings.TrimPrefix(r.URL.Path, "/ws"))
	id = strings.Trim(id, "/")
	if id == "" {
		id = h.defaultID
	}
	bridge := h.get(id)
	if bridge == nil {
		http.Error(w, "unknown device", http.StatusNotFound)
		return
	}
	bridge.handleWS(w, r, token)
}

func (h *Hub) health(w http.ResponseWriter, _ *http.Request) {
	payload := map[string]any{
		"ok":            true,
		"version":       version,
		"defaultDevice": h.defaultID,
	}
	if bridge := h.defaultDevice(); bridge != nil {
		for key, value := range bridge.healthData() {
			payload[key] = value
		}
	}
	devices := make([]map[string]any, 0)
	for _, bridge := range h.all() {
		devices = append(devices, bridge.healthData())
	}
	payload["devices"] = devices
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(payload)
}

func (h *Hub) devicesJSON(w http.ResponseWriter, _ *http.Request) {
	devices := make([]map[string]any, 0)
	for _, bridge := range h.all() {
		devices = append(devices, bridge.healthData())
	}
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"defaultDevice": h.defaultID,
		"devices":       devices,
	})
}

func (h *Hub) index(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	fmt.Fprintf(w, "AV-WS-Bridge %s\nDefault device: %s\n\n", version, h.defaultID)
	for _, bridge := range h.all() {
		fmt.Fprintf(w, "%s\t%s\t%s\t/ws/%s\n", bridge.id, bridge.model.Description(), bridge.transportDescription(), bridge.id)
	}
	fmt.Fprintln(w, "\nFirmware: /firmware?device=<id>\nDevices: /devices")
}

func (h *Hub) handleFirmwarePage(w http.ResponseWriter, r *http.Request, token string) {
	bridge, ok := h.deviceFromRequest(r)
	if !ok {
		http.Error(w, "unknown device", http.StatusNotFound)
		return
	}
	bridge.handleFirmwarePage(w, r, token)
}

func (h *Hub) handleFirmwareStatus(w http.ResponseWriter, r *http.Request, token string) {
	bridge, ok := h.deviceFromRequest(r)
	if !ok {
		http.Error(w, "unknown device", http.StatusNotFound)
		return
	}
	bridge.handleFirmwareStatus(w, r, token)
}
