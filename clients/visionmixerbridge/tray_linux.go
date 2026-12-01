//go:build linux

package main

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log"
	"os"
	"strings"
	"time"

	"github.com/gogpu/systray"
)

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

func statusMenu(bridge *Bridge, model Model, channel int, baud int, listen string, refresh func()) *systray.Menu {
	menu := systray.NewMenu()
	menu.Add("Vision Mixer Bridge", func() {}).SetDisabled(true)
	menu.Add("Model: "+model.Description(), func() {}).SetDisabled(true)
	menu.Add("MIDI: "+bridge.transportDescription(), func() {}).SetDisabled(true)
	menu.Add(fmt.Sprintf("Channel: %d", channel), func() {}).SetDisabled(true)
	menu.AddSeparator()

	devices := systray.NewMenu()
	devices.Add("Current: "+bridge.transportDescription(), func() {}).SetDisabled(true)
	devices.AddSeparator()
	for _, device := range discoverDevices() {
		spec := device.Spec
		item := devices.Add(device.Label, func() {
			if err := bridge.connectTransport(spec, baud); err != nil {
				log.Printf("connect MIDI device %s: %v", spec, err)
				return
			}
			log.Printf("connected MIDI device %s", spec)
			refresh()
		})
		if spec == bridge.transportDescription() {
			item.SetChecked(true)
		}
	}
	devices.AddSeparator()
	devices.Add("Rescan devices", func() {
		refresh()
	})
	menu.AddSubmenu("Connected devices", devices)

	services := systray.NewMenu()
	addresses := bridge.clientAddresses()
	services.Add(fmt.Sprintf("WebSocket clients: %d", len(addresses)), func() {}).SetDisabled(true)
	if len(addresses) == 0 {
		services.Add("No control connections", func() {}).SetDisabled(true)
	} else {
		for _, address := range addresses {
			services.Add(address, func() {}).SetDisabled(true)
		}
	}
	services.AddSeparator()
	services.Add("Health: "+healthURL(listen), func() {}).SetDisabled(true)
	menu.AddSubmenu("Connected services", services)

	menu.AddSeparator()
	menu.Add("Quit Vision Mixer Bridge", func() {
		os.Exit(0)
	})
	return menu
}

func startTray(bridge *Bridge, model Model, channel int, baud int, listen string) {
	tray := systray.New().
		SetAppName("Vision Mixer Bridge").
		SetIcon(trayIcon()).
		SetTooltip("Vision Mixer Bridge · " + model.Description()).
		SetMenu(statusMenu(bridge, model, channel, baud, listen, func() {}))

	var refresh func()
	refresh = func() {
		tray.SetMenu(statusMenu(bridge, model, channel, baud, listen, refresh))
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
