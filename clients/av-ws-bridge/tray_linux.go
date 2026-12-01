//go:build linux

package main

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/gogpu/systray"
)

var errNoFilePicker = errors.New("no graphical file picker found")

func trayIcon() []byte {
	icon := image.NewRGBA(image.Rect(0, 0, 32, 32))
	for y := 0; y < 32; y++ {
		for x := 0; x < 32; x++ {
			icon.Set(x, y, color.RGBA{R: 8, G: 16, B: 28, A: 255})
		}
	}
	cyan := color.RGBA{R: 76, G: 194, B: 255, A: 255}
	white := color.RGBA{R: 235, G: 245, B: 255, A: 255}
	for y := 8; y < 25; y++ {
		for x := 7; x < 11; x++ {
			icon.Set(x, y, cyan)
		}
		for x := 21; x < 25; x++ {
			icon.Set(x, y, cyan)
		}
	}
	for y := 0; y < 10; y++ {
		for x := 0; x < y+1; x++ {
			icon.Set(11+x, 9+y, white)
			icon.Set(20-x, 9+y, white)
		}
	}
	var buffer bytes.Buffer
	_ = png.Encode(&buffer, icon)
	return buffer.Bytes()
}

func healthURL(listen string) string {
	address := listen
	if strings.HasPrefix(address, "0.0.0.0:") {
		address = "127.0.0.1:" + strings.TrimPrefix(address, "0.0.0.0:")
	}
	if strings.HasPrefix(address, "[::]:") || strings.HasPrefix(address, ":") {
		address = "127.0.0.1:" + strings.TrimPrefix(strings.TrimPrefix(address, "[::]"), ":")
	}
	return "http://" + address + "/health"
}

func firmwarePageURL(listen, token, deviceID string) string {
	target := strings.TrimSuffix(healthURL(listen), "/health") + "/firmware"
	query := url.Values{}
	if deviceID != "" {
		query.Set("device", deviceID)
	}
	if token != "" {
		query.Set("token", token)
	}
	if encoded := query.Encode(); encoded != "" {
		target += "?" + encoded
	}
	return target
}

func openURL(target string) error {
	launchers := [][]string{
		{"xdg-open", target},
		{"gio", "open", target},
		{"kde-open5", target},
		{"x-www-browser", target},
	}
	var lastErr error
	for _, launcher := range launchers {
		if _, err := exec.LookPath(launcher[0]); err != nil {
			lastErr = err
			continue
		}
		if err := exec.Command(launcher[0], launcher[1:]...).Start(); err != nil {
			lastErr = err
			continue
		}
		return nil
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("no browser launcher found")
	}
	return fmt.Errorf("%w; open %s", lastErr, target)
}

func pickFirmwareFile() (string, error) {
	pickers := [][]string{
		{"zenity", "--file-selection", "--title=Select firmware file", "--file-filter=Firmware files | *.syx *.mid *.midi *.bin"},
		{"kdialog", "--getopenfilename", ".", "Firmware files (*.syx *.mid *.midi *.bin)"},
		{"yad", "--file-selection", "--title=Select firmware file"},
	}
	for _, picker := range pickers {
		if _, err := exec.LookPath(picker[0]); err != nil {
			continue
		}
		output, err := exec.Command(picker[0], picker[1:]...).Output()
		if err != nil {
			return "", err
		}
		path := strings.TrimSpace(string(output))
		if path != "" {
			return path, nil
		}
		return "", errors.New("no firmware file selected")
	}
	return "", errNoFilePicker
}

func promptFirmware(bridge *Bridge, listen, token string) {
	path, err := pickFirmwareFile()
	if errors.Is(err, errNoFilePicker) {
		if err := openURL(firmwarePageURL(listen, token, bridge.id)); err != nil {
			log.Printf("open firmware page: %v", err)
		}
		return
	}
	if err != nil {
		log.Printf("firmware file selection canceled: %v", err)
		return
	}
	go func() {
		if err := bridge.sendFirmwareFile(path); err != nil {
			log.Printf("firmware update for %s failed: %v", bridge.id, err)
			return
		}
		log.Printf("firmware update sent to %s from %s", bridge.id, path)
	}()
}

func firmwareLabel(bridge *Bridge) string {
	firmware := bridge.firmwareStatus()
	if firmware.Active {
		percent := 0
		if firmware.TotalBytes > 0 {
			percent = firmware.SentBytes * 100 / firmware.TotalBytes
		}
		return fmt.Sprintf("Update firmware… (sending %d%%)", percent)
	}
	if firmware.Error != "" {
		return "Update firmware… (last update failed)"
	}
	return "Update firmware…"
}

func midiDeviceMenu(hub *Hub, bridge *Bridge, baud int, refresh func(), available []MidiDevice) *systray.Menu {
	menu := systray.NewMenu()
	menu.Add("Current: "+bridge.transportDescription(), func() {}).SetDisabled(true)
	menu.AddSeparator()
	for _, device := range available {
		spec := device.Spec
		item := menu.Add(device.Label, func() {
			if err := bridge.connectTransport(spec, baud); err != nil {
				log.Printf("connect MIDI device %s for %s: %v", spec, bridge.id, err)
				return
			}
			if err := hub.saveConfig(); err != nil {
				log.Printf("save config after connecting %s: %v", spec, err)
			}
			log.Printf("connected MIDI device %s to %s", spec, bridge.id)
			refresh()
		})
		if spec == bridge.transportDescription() {
			item.SetChecked(true)
		}
	}
	menu.AddSeparator()
	menu.Add("Rescan devices", refresh)
	return menu
}

func truncateText(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	return value[:limit-1] + "…"
}

func deviceMenu(hub *Hub, bridge *Bridge, baud int, listen string, token string, refresh func(), available []MidiDevice) *systray.Menu {
	menu := systray.NewMenu()
	connected, lastError, lastConnectedAt := bridge.connectionStatus()
	status := "Disconnected"
	if connected {
		status = "Connected"
	}
	menu.Add("Status: "+status, func() {}).SetDisabled(true)
	menu.Add("Model: "+bridge.model.Description(), func() {}).SetDisabled(true)
	menu.Add("MIDI: "+bridge.transportDescription(), func() {}).SetDisabled(true)
	menu.Add(fmt.Sprintf("Channel: %d", bridge.channel), func() {}).SetDisabled(true)
	menu.Add("WebSocket: /ws/"+bridge.id, func() {}).SetDisabled(true)
	menu.Add(fmt.Sprintf("Clients: %d", bridge.clientCount()), func() {}).SetDisabled(true)
	if lastConnectedAt != "" {
		menu.Add("Last connected: "+lastConnectedAt, func() {}).SetDisabled(true)
	}
	if lastError != "" {
		menu.Add("Last error: "+truncateText(lastError, 70), func() {}).SetDisabled(true)
	}
	menu.AddSubmenu("MIDI device", midiDeviceMenu(hub, bridge, baud, refresh, available))
	menu.Add("Reconnect now", func() {
		go func() {
			config := bridge.deviceConfig()
			if err := bridge.connectTransport(config.MIDI, config.Baud); err != nil {
				log.Printf("reconnect %s: %v", bridge.id, err)
			}
			refresh()
		}()
	})
	menu.AddSeparator()
	firmwareItem := menu.Add(firmwareLabel(bridge), func() {
		go promptFirmware(bridge, listen, token)
	})
	if !connected {
		firmwareItem.SetDisabled(true)
	}
	return menu
}

func servicesMenu(hub *Hub) *systray.Menu {
	menu := systray.NewMenu()
	for _, bridge := range hub.all() {
		device := systray.NewMenu()
		addresses := bridge.clientAddresses()
		device.Add(fmt.Sprintf("Clients: %d", len(addresses)), func() {}).SetDisabled(true)
		if len(addresses) == 0 {
			device.Add("No control connections", func() {}).SetDisabled(true)
		}
		for _, address := range addresses {
			device.Add(address, func() {}).SetDisabled(true)
		}
		menu.AddSubmenu(bridge.id, device)
	}
	return menu
}

func statusMenu(hub *Hub, baud int, listen string, token string, configPath string, refresh func()) *systray.Menu {
	menu := systray.NewMenu()
	menu.Add("AV-WS-Bridge", func() {}).SetDisabled(true)
	menu.Add(fmt.Sprintf("Devices: %d", len(hub.all())), func() {}).SetDisabled(true)
	menu.Add("Default: "+hub.defaultID, func() {}).SetDisabled(true)
	if configPath != "" {
		menu.Add("Config: "+configPath, func() {}).SetDisabled(true)
		menu.Add("Open config file", func() {
			if err := openURL(configPath); err != nil {
				log.Printf("open config file: %v", err)
			}
		})
	}
	menu.AddSeparator()

	available := discoverDevices()
	for _, bridge := range hub.all() {
		label := bridge.id + " — " + bridge.model.Description()
		if !bridge.isConnected() {
			label += " (disconnected)"
		}
		menu.AddSubmenu(label, deviceMenu(hub, bridge, baud, listen, token, refresh, available))
	}

	menu.AddSeparator()
	menu.AddSubmenu("Connected services", servicesMenu(hub))
	menu.Add("Health: "+healthURL(listen), func() {}).SetDisabled(true)
	menu.AddSeparator()
	menu.Add("Quit AV-WS-Bridge", func() {
		os.Exit(0)
	})
	return menu
}

func startTray(hub *Hub, baud int, listen string, token string, configPath string) {
	tray := systray.New().
		SetAppName("AV-WS-Bridge").
		SetIcon(trayIcon()).
		SetTooltip(fmt.Sprintf("AV-WS-Bridge · %d device(s)", len(hub.all()))).
		SetMenu(statusMenu(hub, baud, listen, token, configPath, func() {}))

	var refresh func()
	refresh = func() {
		tray.SetMenu(statusMenu(hub, baud, listen, token, configPath, refresh))
	}
	refresh()
	tray.Show()

	go func() {
		if err := tray.Run(); err != nil {
			log.Printf("system tray unavailable: %v", err)
		}
	}()
	go func() {
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			refresh()
		}
	}()
}
