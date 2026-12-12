package main

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func TestCastMessageRoundTrip(t *testing.T) {
	encoded := encodeCastMessage("sender", "receiver", nsMedia, `{"type":"LOAD"}`)
	payload, err := decodeCastMessage(encoded)
	if err != nil {
		t.Fatal(err)
	}
	if payload.Source != "sender" || payload.Destination != "receiver" || payload.Namespace != nsMedia {
		t.Fatalf("unexpected envelope: %#v", payload)
	}
	if payload.Payload["type"] != "LOAD" {
		t.Fatalf("unexpected payload: %#v", payload.Payload)
	}
}

func TestNormalizeCastHost(t *testing.T) {
	for input, want := range map[string]string{
		"192.168.1.20":             "192.168.1.20:8009",
		"http://192.168.1.20":      "192.168.1.20:8009",
		"http://192.168.1.20:9000": "192.168.1.20:9000",
		"chromecast.local":         "chromecast.local:8009",
	} {
		got, err := normalizeCastHost(input)
		if err != nil {
			t.Fatalf("%s: %v", input, err)
		}
		if got != want {
			t.Fatalf("%s: got %s, want %s", input, got, want)
		}
	}
}

func TestLiveMP4HubStreamsFragments(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg is not installed")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, ffmpeg,
		"-hide_banner", "-loglevel", "error",
		"-f", "lavfi", "-i", "testsrc=size=320x240:rate=15",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
		"-t", "3",
		"-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency",
		"-g", "15", "-keyint_min", "15", "-sc_threshold", "0", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-b:a", "96k", "-ac", "2",
		"-f", "mp4",
		"-movflags", "frag_keyframe+empty_moov+default_base_moof",
		"-frag_duration", "100000", "-flush_packets", "1",
		"pipe:1",
	)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}

	hub := newMP4Hub("test-token")
	done := make(chan error, 1)
	go func() { done <- hub.Pump(stdout) }()

	select {
	case <-hub.Ready():
	case <-ctx.Done():
		t.Fatalf("stream was not ready: %s", stderr.String())
	}
	if hub.videoTrack == 0 {
		t.Fatal("expected the MP4 video track to be parsed")
	}

	server := httptest.NewServer(http.HandlerFunc(hub.ServeHTTP))
	defer server.Close()
	request, _ := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/cast/stream/test-token.mp4", nil)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("unexpected status %d", response.StatusCode)
	}
	if contentType := response.Header.Get("content-type"); contentType != "video/mp4" {
		t.Fatalf("unexpected content type %q", contentType)
	}
	buffer := make([]byte, 4096)
	read, err := io.ReadFull(response.Body, buffer)
	if err != nil && err != io.ErrUnexpectedEOF {
		t.Fatal(err)
	}
	if read == 0 || !strings.Contains(string(buffer), "ftyp") {
		t.Fatalf("expected an MP4 init segment, got %d bytes", read)
	}
	_ = cmd.Wait()
	<-done
}
