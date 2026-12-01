package main

import (
	"bytes"
	"encoding/binary"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

type captureTransport struct {
	mu   sync.Mutex
	data []byte
}

func (c *captureTransport) Read(_ []byte) (int, error) { return 0, io.EOF }

func (c *captureTransport) Write(data []byte) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.data = append(c.data, data...)
	return len(data), nil
}

func (c *captureTransport) Close() error { return nil }

func (c *captureTransport) Description() string { return "test" }

func (c *captureTransport) bytes() []byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]byte(nil), c.data...)
}

func TestParseSysexFirmware(t *testing.T) {
	data := []byte("\n\xf0\x41\x10\xf7\n\xf0\x7d\x01\x02\xf7\n")
	messages, err := parseSysexStream(data)
	if err != nil {
		t.Fatal(err)
	}
	if len(messages) != 2 {
		t.Fatalf("got %d messages", len(messages))
	}
	if !bytes.Equal(messages[0], []byte{0xf0, 0x41, 0x10, 0xf7}) {
		t.Fatalf("message 0 = %v", messages[0])
	}
	if !bytes.Equal(messages[1], []byte{0xf0, 0x7d, 0x01, 0x02, 0xf7}) {
		t.Fatalf("message 1 = %v", messages[1])
	}
}

func TestParseMidiFirmware(t *testing.T) {
	track := []byte{
		0x00, 0xf0, 0x04, 0x01, 0x02, 0x03, 0xf7,
		0x00, 0xff, 0x2f, 0x00,
	}
	var file bytes.Buffer
	file.WriteString("MThd")
	_ = binary.Write(&file, binary.BigEndian, uint32(6))
	_ = binary.Write(&file, binary.BigEndian, uint16(0))
	_ = binary.Write(&file, binary.BigEndian, uint16(1))
	_ = binary.Write(&file, binary.BigEndian, uint16(96))
	file.WriteString("MTrk")
	_ = binary.Write(&file, binary.BigEndian, uint32(len(track)))
	file.Write(track)

	messages, err := parseMidiSysex(file.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if len(messages) != 1 {
		t.Fatalf("got %d messages", len(messages))
	}
	if !bytes.Equal(messages[0], []byte{0xf0, 0x01, 0x02, 0x03, 0xf7}) {
		t.Fatalf("message = %v", messages[0])
	}
}

func TestRejectsRawBinaryFirmware(t *testing.T) {
	_, err := firmwareMessages(&V1HDModel{}, "V-1HD_ver2070.bin", []byte{0x00, 0x01, 0x02})
	if err == nil {
		t.Fatal("raw binary firmware should be rejected without a model formatter")
	}
}

func TestFirmwareSender(t *testing.T) {
	transport := &captureTransport{}
	bridge := newBridge("default", transport, 1, &V1HDModel{})
	messages := [][]byte{
		{0xf0, 0x41, 0x10, 0x01, 0xf7},
		{0xf0, 0x41, 0x10, 0x02, 0xf7},
	}
	if err := bridge.startFirmware("test.syx", messages); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for bridge.firmwareRunning() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	status := bridge.firmwareStatus()
	if status.Active {
		t.Fatal("firmware update did not finish")
	}
	if status.Error != "" {
		t.Fatal(status.Error)
	}
	if status.SentMessages != 2 || status.SentBytes != 10 || status.Messages != 2 {
		t.Fatalf("unexpected status: %+v", status)
	}
	want := append(append([]byte(nil), messages[0]...), messages[1]...)
	if !bytes.Equal(transport.bytes(), want) {
		t.Fatalf("sent %v want %v", transport.bytes(), want)
	}
}

func TestFirmwareUploadHandler(t *testing.T) {
	transport := &captureTransport{}
	bridge := newBridge("default", transport, 1, &V1HDModel{})

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("firmware", "update.syx")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write([]byte{0xf0, 0x7d, 0x01, 0xf7}); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodPost, "/firmware", &body)
	request.Header.Set("content-type", writer.FormDataContentType())
	response := httptest.NewRecorder()
	bridge.handleFirmwarePage(response, request, "")
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}

	deadline := time.Now().Add(2 * time.Second)
	for bridge.firmwareRunning() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if !bytes.Equal(transport.bytes(), []byte{0xf0, 0x7d, 0x01, 0xf7}) {
		t.Fatalf("sent %v", transport.bytes())
	}
}

func TestFirmwareToken(t *testing.T) {
	bridge := newBridge("default", &captureTransport{}, 1, &V1HDModel{})
	request := httptest.NewRequest(http.MethodGet, "/firmware", nil)
	response := httptest.NewRecorder()
	bridge.handleFirmwarePage(response, request, "secret")
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d", response.Code)
	}

	request = httptest.NewRequest(http.MethodGet, "/firmware?token=secret", nil)
	response = httptest.NewRecorder()
	bridge.handleFirmwarePage(response, request, "secret")
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}
	if !bytes.Contains(response.Body.Bytes(), []byte("Send firmware")) {
		t.Fatal("firmware page missing upload form")
	}
}
