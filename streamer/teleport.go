package main

import (
	"encoding/binary"
	"fmt"
	"io"
	"log"
	"net"
	"sync"
	"time"
)

// teleportHub is a minimal OBS Teleport sender. OBS Teleport is a TCP video
// transport; each connection receives a stream of JPEG packets preceded by the
// Teleport header and image header. Receivers can use the Manual IP field in
// OBS Teleport to connect directly to this port.
type teleportHub struct {
	listener net.Listener
	port     int
	onChange func()

	mu      sync.Mutex
	clients map[net.Conn]chan []byte
	closed  bool
}

func newTeleportHub(port int, onChange func()) (*teleportHub, error) {
	listener, err := net.Listen("tcp", fmt.Sprintf("0.0.0.0:%d", port))
	if err != nil {
		return nil, err
	}
	hub := &teleportHub{
		listener: listener,
		port:     port,
		onChange: onChange,
		clients:  map[net.Conn]chan []byte{},
	}
	go hub.accept()
	return hub, nil
}

func (h *teleportHub) Port() int {
	return h.port
}

func (h *teleportHub) Clients() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}

func (h *teleportHub) accept() {
	for {
		conn, err := h.listener.Accept()
		if err != nil {
			h.mu.Lock()
			closed := h.closed
			h.mu.Unlock()
			if !closed {
				log.Printf("teleport accept failed: %v", err)
			}
			return
		}
		queue := make(chan []byte, 8)
		h.mu.Lock()
		if h.closed {
			h.mu.Unlock()
			_ = conn.Close()
			return
		}
		h.clients[conn] = queue
		h.mu.Unlock()
		log.Printf("teleport: client connected from %s", conn.RemoteAddr())
		go h.writer(conn, queue)
		go h.reader(conn)
		h.notify()
	}
}

func (h *teleportHub) writer(conn net.Conn, queue chan []byte) {
	for packet := range queue {
		if _, err := conn.Write(packet); err != nil {
			_ = conn.Close()
			return
		}
	}
}

func (h *teleportHub) reader(conn net.Conn) {
	// OBS Teleport receivers normally do not send anything. Reading detects
	// disconnects and keeps the connection drained.
	_, _ = io.Copy(io.Discard, conn)
	h.remove(conn)
}

func (h *teleportHub) remove(conn net.Conn) {
	h.mu.Lock()
	queue, exists := h.clients[conn]
	if exists {
		delete(h.clients, conn)
		close(queue)
	}
	h.mu.Unlock()
	if exists {
		log.Printf("teleport: client disconnected from %s", conn.RemoteAddr())
		h.notify()
	}
}

func (h *teleportHub) Send(jpeg []byte) {
	if len(jpeg) == 0 {
		return
	}
	packet := teleportPacket(jpeg)
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, queue := range h.clients {
		select {
		case queue <- packet:
		default:
			// Slow receiver: drop this frame rather than stalling the capture.
		}
	}
}

func (h *teleportHub) notify() {
	if h.onChange != nil {
		go h.onChange()
	}
}

func (h *teleportHub) Close() {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return
	}
	h.closed = true
	_ = h.listener.Close()
	for conn, queue := range h.clients {
		delete(h.clients, conn)
		close(queue)
		_ = conn.Close()
	}
	h.mu.Unlock()
	h.notify()
}

// Teleport header layout (little-endian):
//
//	[4]byte type ("JPEG"), uint64 timestamp, int32 payload size
//	ImageHeader: 16 float32 colour matrix, 3 float32 range min, 3 float32 range max
//	JPEG payload
func teleportPacket(jpeg []byte) []byte {
	const headerSize = 16
	const imageHeaderSize = (16 + 3 + 3) * 4
	packet := make([]byte, headerSize+imageHeaderSize+len(jpeg))
	copy(packet[0:4], "JPEG")
	binary.LittleEndian.PutUint64(packet[4:12], uint64(time.Now().UnixNano()))
	binary.LittleEndian.PutUint32(packet[12:16], uint32(len(jpeg)))
	// The colour fields are optional for receivers that decode the JPEG
	// directly. Zeros keep the packet layout correct for OBS Teleport.
	copy(packet[headerSize+imageHeaderSize:], jpeg)
	return packet
}
