package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
)

type Config struct {
	Version          int            `json:"version"`
	Listen           string         `json:"listen"`
	Token            string         `json:"token,omitempty"`
	Tray             *bool          `json:"tray,omitempty"`
	Baud             int            `json:"baud"`
	ReconnectSeconds int            `json:"reconnectSeconds"`
	Devices          []DeviceConfig `json:"devices"`
}

func boolPointer(value bool) *bool {
	return &value
}

func (c Config) trayEnabled() bool {
	if c.Tray == nil {
		return true
	}
	return *c.Tray
}

func defaultConfig() Config {
	return Config{
		Version:          1,
		Listen:           "0.0.0.0:9123",
		Tray:             boolPointer(true),
		Baud:             31250,
		ReconnectSeconds: 3,
		Devices: []DeviceConfig{{
			ID:      "v1hd",
			Model:   "v1hd",
			MIDI:    "auto",
			Channel: 1,
			Baud:    31250,
		}},
	}
}

func defaultConfigPath() string {
	directory, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(directory, "AV-WS-Bridge", "config.json")
}

func normaliseConfig(config Config) (Config, error) {
	if config.Version == 0 {
		config.Version = 1
	}
	if config.Version != 1 {
		return config, fmt.Errorf("unsupported config version %d", config.Version)
	}
	config.Listen = strings.TrimSpace(config.Listen)
	if config.Listen == "" {
		config.Listen = "0.0.0.0:9123"
	}
	if config.Tray == nil {
		config.Tray = boolPointer(true)
	}
	if config.Baud == 0 {
		config.Baud = 31250
	}
	if config.Baud < 1 {
		return config, errors.New("config baud must be positive")
	}
	if config.ReconnectSeconds == 0 {
		config.ReconnectSeconds = 3
	}
	if config.ReconnectSeconds < 1 || config.ReconnectSeconds > 3600 {
		return config, errors.New("config reconnectSeconds must be 1-3600")
	}
	if len(config.Devices) == 0 {
		return config, errors.New("config must contain at least one device")
	}
	seen := make(map[string]bool)
	for index, device := range config.Devices {
		normalised, err := normaliseDeviceConfig(device, config.Baud)
		if err != nil {
			return config, fmt.Errorf("device %d: %w", index+1, err)
		}
		if seen[normalised.ID] {
			return config, fmt.Errorf("duplicate device id %q", normalised.ID)
		}
		seen[normalised.ID] = true
		config.Devices[index] = normalised
	}
	return config, nil
}

func loadConfigFile(path string) (Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Config{}, err
	}
	var config Config
	if err := json.Unmarshal(data, &config); err != nil {
		return Config{}, fmt.Errorf("parse config %s: %w", path, err)
	}
	return normaliseConfig(config)
}

func loadOrCreateConfig(path string, explicit bool) (Config, error) {
	config, err := loadConfigFile(path)
	if err == nil {
		return config, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return Config{}, err
	}
	if explicit {
		return Config{}, fmt.Errorf("config file %s does not exist", path)
	}
	config = defaultConfig()
	if err := saveConfigFile(path, config); err != nil {
		log.Printf("could not create default config %s: %v", path, err)
	}
	return config, nil
}

func saveConfigFile(path string, config Config) error {
	config, err := normaliseConfig(config)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(config, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return err
	}
	return os.Chmod(path, 0o600)
}
