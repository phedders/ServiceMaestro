package main

import (
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLoadOrCreateConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "AV-WS-Bridge", "config.json")
	config, err := loadOrCreateConfig(path, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(config.Devices) != 1 || config.Devices[0].ID != "v1hd" {
		t.Fatalf("unexpected default config: %+v", config)
	}
	if !config.trayEnabled() {
		t.Fatal("tray should default to enabled")
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("config permissions = %o", info.Mode().Perm())
	}

	config.Devices = append(config.Devices, DeviceConfig{
		ID:      "x32",
		Model:   "x32",
		MIDI:    "tcp://127.0.0.1:7000",
		Channel: 1,
		Baud:    31250,
	})
	if err := saveConfigFile(path, config); err != nil {
		t.Fatal(err)
	}
	loaded, err := loadConfigFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(loaded.Devices) != 2 || loaded.Devices[1].ID != "x32" {
		t.Fatalf("unexpected loaded config: %+v", loaded)
	}
}

func TestExplicitMissingConfigFails(t *testing.T) {
	path := filepath.Join(t.TempDir(), "missing.json")
	if _, err := loadOrCreateConfig(path, true); err == nil {
		t.Fatal("explicit missing config should fail")
	}
}

func TestConfigValidation(t *testing.T) {
	if _, err := normaliseConfig(Config{Devices: nil}); err == nil {
		t.Fatal("empty device list should fail")
	}
	if _, err := normaliseConfig(Config{Devices: []DeviceConfig{
		{ID: "same", Model: "x32"},
		{ID: "same", Model: "v1hd"},
	}}); err == nil {
		t.Fatal("duplicate ids should fail")
	}
	config, err := normaliseConfig(Config{
		Devices: []DeviceConfig{{Model: "x32", MIDI: ""}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if config.Devices[0].ID != "x32" || config.Devices[0].MIDI != "auto" {
		t.Fatalf("unexpected normalised device: %+v", config.Devices[0])
	}
	if config.Listen != "0.0.0.0:9123" || config.ReconnectSeconds != 3 {
		t.Fatalf("unexpected defaults: %+v", config)
	}
}

func TestReconnectLoopConnectsLateDevice(t *testing.T) {
	// Grab a free TCP port, then let the bridge start before the MIDI relay exists.
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := listener.Addr().String()
	_ = listener.Close()

	bridge := newConfiguredBridge(DeviceConfig{
		ID:      "late",
		Model:   "x32",
		MIDI:    "tcp://" + address,
		Channel: 1,
		Baud:    31250,
	}, newX32Model(), 20*time.Millisecond)
	bridge.start()
	defer bridge.stop()

	time.Sleep(80 * time.Millisecond)
	if bridge.isConnected() {
		t.Fatal("bridge should not be connected before the relay exists")
	}

	listener, err = net.Listen("tcp", address)
	if err != nil {
		t.Skipf("could not reclaim test port: %v", err)
	}
	defer listener.Close()
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = conn.Read(make([]byte, 128))
	}()

	deadline := time.Now().Add(2 * time.Second)
	for !bridge.isConnected() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !bridge.isConnected() {
		t.Fatal("bridge did not reconnect when the MIDI relay appeared")
	}
	connected, _, _ := bridge.connectionStatus()
	if !connected {
		t.Fatal("connection status should be connected")
	}
}

func TestDefaultConfigPathName(t *testing.T) {
	path := defaultConfigPath()
	if path == "" {
		t.Skip("user config directory is unavailable")
	}
	if !strings.HasSuffix(path, filepath.Join("AV-WS-Bridge", "config.json")) {
		t.Fatalf("unexpected config path %q", path)
	}
}
