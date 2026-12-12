package main

import (
	"encoding/binary"
	"io"
	"net"
	"strconv"
	"testing"
	"time"
)

func TestParseResolution(t *testing.T) {
	for _, value := range []string{"1920x1080", "1280x720", " 3840X2160 "} {
		if width, height, ok := parseResolution(value); !ok || width <= 0 || height <= 0 {
			t.Fatalf("expected %q to parse", value)
		}
	}
	for _, value := range []string{"", "1920", "1920x", "x1080", "100x50"} {
		if _, _, ok := parseResolution(value); ok {
			t.Fatalf("expected %q to be rejected", value)
		}
	}
}

func TestTeleportPacketLayout(t *testing.T) {
	jpeg := []byte{1, 2, 3, 4, 5}
	packet := teleportPacket(jpeg)
	if string(packet[0:4]) != "JPEG" {
		t.Fatalf("unexpected type %q", packet[0:4])
	}
	if size := int(binary.LittleEndian.Uint32(packet[12:16])); size != len(jpeg) {
		t.Fatalf("size = %d, want %d", size, len(jpeg))
	}
	if timestamp := binary.LittleEndian.Uint64(packet[4:12]); timestamp == 0 {
		t.Fatal("timestamp should be set")
	}
	const header = 16 + (16+3+3)*4
	if got := packet[header:]; string(got) != string(jpeg) {
		t.Fatalf("payload = %v, want %v", got, jpeg)
	}
}

func TestTeleportHubSendsToReceiver(t *testing.T) {
	probe, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := probe.Addr().(*net.TCPAddr).Port
	_ = probe.Close()

	changed := make(chan int, 4)
	var hub *teleportHub
	hub, err = newTeleportHub(port, func() {
		changed <- hub.Clients()
	})
	if err != nil {
		t.Fatal(err)
	}
	defer hub.Close()

	conn, err := net.Dial("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	deadline := time.Now().Add(2 * time.Second)
	for hub.Clients() == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if hub.Clients() != 1 {
		t.Fatalf("clients = %d, want 1", hub.Clients())
	}

	jpeg := []byte("jpeg-data")
	hub.Send(jpeg)
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	buf := make([]byte, 16+(16+3+3)*4+len(jpeg))
	if _, err := io.ReadFull(conn, buf); err != nil {
		t.Fatal(err)
	}
	if string(buf[0:4]) != "JPEG" {
		t.Fatalf("unexpected packet type %q", buf[0:4])
	}
	const header = 16 + (16+3+3)*4
	if string(buf[header:]) != string(jpeg) {
		t.Fatalf("payload = %q, want %q", buf[header:], jpeg)
	}
}
