package main

import (
	"fmt"
	"time"

	"go.bug.st/serial"
)

type serialTransport struct {
	port   serial.Port
	device string
}

func (s *serialTransport) Read(buffer []byte) (int, error) {
	return s.port.Read(buffer)
}

func (s *serialTransport) Write(buffer []byte) (int, error) {
	return s.port.Write(buffer)
}

func (s *serialTransport) Close() error {
	return s.port.Close()
}

func (s *serialTransport) Description() string {
	return "serial:" + s.device
}

func openSerialTransport(device string, baud int) (Transport, error) {
	port, err := serial.Open(device, &serial.Mode{
		BaudRate: baud,
		DataBits: 8,
		Parity:   serial.NoParity,
		StopBits: serial.OneStopBit,
	})
	if err != nil {
		return nil, fmt.Errorf("open serial MIDI device %s: %w", device, err)
	}
	_ = port.SetReadTimeout(250 * time.Millisecond)
	return &serialTransport{port: port, device: device}, nil
}
