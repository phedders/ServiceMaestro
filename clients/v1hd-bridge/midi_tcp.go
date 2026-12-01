package main

import (
	"fmt"
	"net"
	"time"
)

type tcpTransport struct {
	net.Conn
	address string
}

func (t *tcpTransport) Description() string {
	return "tcp://" + t.address
}

func openTCPTransport(address string) (Transport, error) {
	conn, err := net.DialTimeout("tcp", address, 5*time.Second)
	if err != nil {
		return nil, fmt.Errorf("connect to MIDI TCP bridge %s: %w", address, err)
	}
	return &tcpTransport{Conn: conn, address: address}, nil
}
