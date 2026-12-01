package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestParseDeviceConfig(t *testing.T) {
	config, err := parseDeviceConfig("id=desk,model=x32,midi=/dev/snd/midiC2D0,channel=2,baud=38400", 31250, "v1hd")
	if err != nil {
		t.Fatal(err)
	}
	if config.ID != "desk" || config.Model != "x32" || config.MIDI != "/dev/snd/midiC2D0" {
		t.Fatalf("unexpected config: %+v", config)
	}
	if config.Channel != 2 || config.Baud != 38400 {
		t.Fatalf("unexpected channel/baud: %+v", config)
	}

	if _, err := parseDeviceConfig("model=x32,channel=17", 31250, "v1hd"); err == nil {
		t.Fatal("invalid channel should fail")
	}
	if _, err := parseDeviceConfig("model=x32,unknown=1", 31250, "v1hd"); err == nil {
		t.Fatal("unknown option should fail")
	}
	if _, err := parseDeviceConfig("model=x32,id=bad/id", 31250, "v1hd"); err == nil {
		t.Fatal("invalid id should fail")
	}
	pathDevice, err := parseDeviceConfig("/dev/snd/by-id/usb-KUWEE_Technology_MIDI_Pedal_CD70134331323033-00", 31250, "chocolate")
	if err != nil {
		t.Fatal(err)
	}
	if pathDevice.Model != "chocolate" || pathDevice.MIDI != "/dev/snd/by-id/usb-KUWEE_Technology_MIDI_Pedal_CD70134331323033-00" {
		t.Fatalf("unexpected path device: %+v", pathDevice)
	}
	if pathDevice.ID != "usb-KUWEE_Technology_MIDI_Pedal_CD70134331323033-00" {
		t.Fatalf("path device id = %q", pathDevice.ID)
	}
}

func TestDeviceConfigsLegacyAndDuplicates(t *testing.T) {
	configs, err := deviceConfigs(nil, DeviceConfig{Model: "v1hd", MIDI: "auto", Channel: 1}, 31250)
	if err != nil {
		t.Fatal(err)
	}
	if len(configs) != 1 || configs[0].ID != "default" {
		t.Fatalf("unexpected legacy configs: %+v", configs)
	}
	if _, err := deviceConfigs([]string{
		"id=desk,model=x32",
		"id=desk,model=v1hd",
	}, DeviceConfig{}, 31250); err == nil {
		t.Fatal("duplicate ids should fail")
	}
	configs, err = deviceConfigs([]string{
		"id=v1hd,model=v1hd,midi=/dev/snd/midiC1D0",
		"id=x32,model=x32,midi=/dev/snd/midiC2D0",
	}, DeviceConfig{}, 31250)
	if err != nil {
		t.Fatal(err)
	}
	if len(configs) != 2 || configs[0].ID != "v1hd" || configs[1].ID != "x32" {
		t.Fatalf("unexpected configs: %+v", configs)
	}
}

func TestHubListsMultipleDevices(t *testing.T) {
	hub := newHub()
	hub.add(newBridge("v1hd", &captureTransport{}, 1, &V1HDModel{}))
	hub.add(newBridge("x32", &captureTransport{}, 1, newX32Model()))

	if hub.defaultID != "v1hd" {
		t.Fatalf("default = %q", hub.defaultID)
	}
	if len(hub.all()) != 2 {
		t.Fatalf("devices = %d", len(hub.all()))
	}
	if hub.get("x32") == nil || hub.get("missing") != nil {
		t.Fatal("device lookup failed")
	}

	request := httptest.NewRequest(http.MethodGet, "/devices", nil)
	response := httptest.NewRecorder()
	hub.devicesJSON(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}
	var payload struct {
		Default string           `json:"defaultDevice"`
		Devices []map[string]any `json:"devices"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Default != "v1hd" || len(payload.Devices) != 2 {
		t.Fatalf("unexpected payload: %+v", payload)
	}
}

func TestHubUnknownFirmwareDevice(t *testing.T) {
	hub := newHub()
	hub.add(newBridge("v1hd", &captureTransport{}, 1, &V1HDModel{}))
	request := httptest.NewRequest(http.MethodGet, "/firmware?device=missing", nil)
	response := httptest.NewRecorder()
	hub.handleFirmwarePage(response, request, "")
	if response.Code != http.StatusNotFound {
		t.Fatalf("status = %d", response.Code)
	}
}

func TestHubWebSocketRoutes(t *testing.T) {
	hub := newHub()
	hub.setDefault("v1hd")
	hub.add(newBridge("v1hd", &captureTransport{}, 1, &V1HDModel{}))
	hub.add(newBridge("x32", &captureTransport{}, 1, newX32Model()))

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hub.handleWS(w, r, "")
	}))
	defer server.Close()
	base := "ws" + strings.TrimPrefix(server.URL, "http")

	readHello := func(path string) string {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		conn, _, err := websocket.Dial(ctx, base+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close(websocket.StatusNormalClosure, "")
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var message map[string]any
		if err := json.Unmarshal(data, &message); err != nil {
			t.Fatal(err)
		}
		if message["type"] != "hello" {
			t.Fatalf("first message = %v", message)
		}
		return message["device"].(string)
	}

	if device := readHello("/ws"); device != "v1hd" {
		t.Fatalf("default device = %q", device)
	}
	if device := readHello("/ws/x32"); device != "x32" {
		t.Fatalf("x32 device = %q", device)
	}
}

func TestHubSavesDeviceConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "AV-WS-Bridge", "config.json")
	hub := newHub()
	config := defaultConfig()
	config.Devices = nil
	hub.setConfig(path, config)
	hub.setDefault("desk")
	hub.add(newBridge("desk", &captureTransport{}, 1, newX32Model()))
	if err := hub.saveConfig(); err != nil {
		t.Fatal(err)
	}
	loaded, err := loadConfigFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(loaded.Devices) != 1 || loaded.Devices[0].ID != "desk" {
		t.Fatalf("unexpected saved devices: %+v", loaded.Devices)
	}
}

func TestDeviceConfigsRawPaths(t *testing.T) {
	configs, err := deviceConfigs([]string{
		"/dev/snd/by-id/usb-KUWEE_Technology_MIDI_Pedal_CD70134331323033-00",
		"/dev/snd/by-id/usb-Other_Pedal_1234-00",
	}, DeviceConfig{Model: "chocolate"}, 31250)
	if err != nil {
		t.Fatal(err)
	}
	if len(configs) != 2 {
		t.Fatalf("configs = %d", len(configs))
	}
	if configs[0].Model != "chocolate" || configs[1].Model != "chocolate" {
		t.Fatalf("models = %+v", configs)
	}
	if configs[0].ID == configs[1].ID {
		t.Fatalf("raw paths need distinct ids: %+v", configs)
	}
}
