package main

import (
	"context"
	"fmt"
	"net"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/grandcat/zeroconf"
)

// discoverCastDevices browses mDNS for Cast devices. Direct IP entries bypass
// this and only use normalizeCastHost.
func discoverCastDevices(ctx context.Context, timeout time.Duration) ([]castDevice, error) {
	resolver, err := zeroconf.NewResolver(nil)
	if err != nil {
		return nil, fmt.Errorf("mDNS resolver unavailable: %w", err)
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	entries := make(chan *zeroconf.ServiceEntry)
	devices := map[string]castDevice{}
	done := make(chan struct{})
	go func() {
		defer close(done)
		for entry := range entries {
			device := castDeviceFromEntry(entry)
			if device.Host == "" {
				continue
			}
			key := device.ID
			if key == "" {
				key = device.Host
			}
			if existing, ok := devices[key]; !ok || existing.Name == "" {
				devices[key] = device
			}
		}
	}()

	if err := resolver.Browse(ctx, "_googlecast._tcp", "local.", entries); err != nil && ctx.Err() == nil {
		return nil, fmt.Errorf("mDNS browse failed: %w", err)
	}
	<-ctx.Done()
	<-done

	result := make([]castDevice, 0, len(devices))
	for _, device := range devices {
		result = append(result, device)
	}
	sort.Slice(result, func(i, j int) bool {
		left, right := strings.ToLower(result[i].Name), strings.ToLower(result[j].Name)
		if left == right {
			return result[i].Host < result[j].Host
		}
		return left < right
	})
	return result, nil
}

func castDeviceFromEntry(entry *zeroconf.ServiceEntry) castDevice {
	device := castDevice{
		Name:  strings.TrimSuffix(entry.Instance, "."),
		Host:  entry.HostName,
		Port:  entry.Port,
		Model: "",
	}
	for _, text := range entry.Text {
		key, value, found := strings.Cut(text, "=")
		if !found {
			continue
		}
		switch key {
		case "id":
			device.ID = value
		case "fn":
			device.Name = value
		case "md":
			device.Model = value
		}
	}
	if device.Name == "" {
		device.Name = device.ID
	}
	if len(entry.AddrIPv4) > 0 {
		device.Host = entry.AddrIPv4[0].String()
	} else if len(entry.AddrIPv6) > 0 {
		device.Host = entry.AddrIPv6[0].String()
	}
	if device.Port == 0 {
		device.Port = castPort
	}
	return device
}

func normalizeCastHost(value string) (string, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return "", fmt.Errorf("enter a Chromecast address")
	}
	if strings.Contains(value, "://") {
		parsed, err := url.Parse(value)
		if err != nil {
			return "", fmt.Errorf("invalid Chromecast address: %w", err)
		}
		value = parsed.Host
	}
	value = strings.TrimSuffix(value, "/")
	if strings.HasPrefix(value, "[") && strings.HasSuffix(value, "]") {
		value = strings.TrimSuffix(strings.TrimPrefix(value, "["), "]")
	}
	if value == "" {
		return "", fmt.Errorf("enter a Chromecast address")
	}
	if host, port, err := net.SplitHostPort(value); err == nil {
		if host == "" || port == "" {
			return "", fmt.Errorf("invalid Chromecast address")
		}
		return net.JoinHostPort(host, port), nil
	}
	if strings.Count(value, ":") > 1 {
		// Bare IPv6 address.
		return net.JoinHostPort(value, fmt.Sprintf("%d", castPort)), nil
	}
	return net.JoinHostPort(value, fmt.Sprintf("%d", castPort)), nil
}

func castHostOnly(value string) string {
	host, _, err := net.SplitHostPort(value)
	if err != nil {
		return value
	}
	return host
}
