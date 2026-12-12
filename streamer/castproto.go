package main

import (
	"bufio"
	"crypto/tls"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Minimal Cast v2 sender. The CastMessage envelope is a small protobuf; using
// it directly keeps the streamer free of a protobuf toolchain and avoids
// pulling in a full Cast SDK just to launch the default media receiver.

const (
	castPort              = 8009
	castSenderID          = "sender-sm-streamer"
	castReceiverID        = "receiver-0"
	castDefaultReceiverID = "CC1AD845"

	nsConnection = "urn:x-cast:com.google.cast.tp.connection"
	nsHeartbeat  = "urn:x-cast:com.google.cast.tp.heartbeat"
	nsReceiver   = "urn:x-cast:com.google.cast.receiver"
	nsMedia      = "urn:x-cast:com.google.cast.media"

	castMaxMessage   = 65536
	castReadTimeout  = 20 * time.Second
	castWriteTimeout = 10 * time.Second
)

type castDevice struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Host  string `json:"host"`
	Port  int    `json:"port"`
	Model string `json:"model,omitempty"`
}

type castApplication struct {
	AppID       string `json:"appId"`
	DisplayName string `json:"displayName"`
	SessionID   string `json:"sessionId"`
	TransportID string `json:"transportId"`
	IsIdle      bool   `json:"isIdleScreen"`
}

type castMediaStatus struct {
	PlayerState string `json:"playerState"`
	IdleReason  string `json:"idleReason"`
}

type castPayload struct {
	Source      string
	Destination string
	Namespace   string
	Payload     map[string]any
}

type castMessage struct {
	conn    net.Conn
	reader  *bufio.Reader
	host    string
	writeMu sync.Mutex

	mu       sync.Mutex
	request  int
	app      *castApplication
	media    castMediaStatus
	closeErr error

	events   chan map[string]any
	closed   chan struct{}
	closeOne sync.Once
}

func dialCast(host string) (*castMessage, error) {
	host = strings.TrimSpace(host)
	if host == "" {
		return nil, errors.New("cast host is empty")
	}
	if _, _, err := net.SplitHostPort(host); err != nil {
		host = net.JoinHostPort(host, strconv.Itoa(castPort))
	}
	raw, err := net.DialTimeout("tcp", host, 5*time.Second)
	if err != nil {
		return nil, fmt.Errorf("cannot reach Chromecast at %s: %w", host, err)
	}
	tlsConn := tls.Client(raw, &tls.Config{InsecureSkipVerify: true}) // Cast devices use self-signed certificates.
	if err := tlsConn.Handshake(); err != nil {
		_ = raw.Close()
		return nil, fmt.Errorf("Chromecast TLS handshake failed: %w", err)
	}
	c := &castMessage{
		conn:   tlsConn,
		reader: bufio.NewReader(tlsConn),
		host:   host,
		events: make(chan map[string]any, 1024),
		closed: make(chan struct{}),
	}
	go c.readLoop()
	go c.heartbeat()
	if err := c.send(castReceiverID, nsConnection, map[string]any{"type": "CONNECT"}); err != nil {
		_ = c.Close()
		return nil, err
	}
	return c, nil
}

func (c *castMessage) heartbeat() {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-c.closed:
			return
		case <-ticker.C:
			_ = c.send(castReceiverID, nsHeartbeat, map[string]any{"type": "PING"})
		}
	}
}

func (c *castMessage) readLoop() {
	for {
		payload, err := c.readMessage()
		if err != nil {
			c.fail(err)
			return
		}
		if payload.Namespace == nsHeartbeat && payload.Payload["type"] == "PING" {
			_ = c.send(payload.Source, nsHeartbeat, map[string]any{"type": "PONG"})
			continue
		}
		if payload.Namespace == nsReceiver {
			c.handleReceiver(payload.Payload)
		}
		if payload.Namespace == nsMedia {
			c.handleMedia(payload.Payload)
		}
		select {
		case c.events <- payload.Payload:
		default:
			// Launch/load responses are consumed immediately; after playback
			// starts, status events are advisory. Never let a full buffer stop
			// heartbeats or the reader.
		}
	}
}

func (c *castMessage) handleReceiver(payload map[string]any) {
	status, _ := payload["status"].(map[string]any)
	if status == nil {
		return
	}
	apps, _ := status["applications"].([]any)
	var found *castApplication
	for _, entry := range apps {
		raw, _ := entry.(map[string]any)
		if raw == nil {
			continue
		}
		app := &castApplication{
			AppID:       stringValue(raw["appId"]),
			DisplayName: stringValue(raw["displayName"]),
			SessionID:   stringValue(raw["sessionId"]),
			TransportID: stringValue(raw["transportId"]),
			IsIdle:      boolValue(raw["isIdleScreen"]),
		}
		if app.AppID != "" && app.SessionID != "" && app.TransportID != "" {
			found = app
			break
		}
	}
	c.mu.Lock()
	c.app = found
	c.mu.Unlock()
}

func (c *castMessage) handleMedia(payload map[string]any) {
	statuses, _ := payload["status"].([]any)
	if len(statuses) == 0 {
		return
	}
	raw, _ := statuses[0].(map[string]any)
	if raw == nil {
		return
	}
	c.mu.Lock()
	c.media = castMediaStatus{
		PlayerState: stringValue(raw["playerState"]),
		IdleReason:  stringValue(raw["idleReason"]),
	}
	c.mu.Unlock()
}

func (c *castMessage) fail(err error) {
	c.closeOne.Do(func() {
		c.mu.Lock()
		c.closeErr = err
		c.mu.Unlock()
		close(c.closed)
		_ = c.conn.Close()
	})
}

func (c *castMessage) Close() error {
	c.closeOne.Do(func() {
		close(c.closed)
		_ = c.conn.Close()
	})
	return nil
}

func (c *castMessage) Done() <-chan struct{} {
	return c.closed
}

func (c *castMessage) Err() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.closeErr
}

func (c *castMessage) App() *castApplication {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.app == nil {
		return nil
	}
	copy := *c.app
	return &copy
}

func (c *castMessage) Media() castMediaStatus {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.media
}

func (c *castMessage) Launch(appID string) (*castApplication, error) {
	if appID == "" {
		appID = castDefaultReceiverID
	}
	if _, err := c.sendRequest(castReceiverID, nsReceiver, map[string]any{
		"type":  "LAUNCH",
		"appId": appID,
	}); err != nil {
		return nil, err
	}
	deadline := time.Now().Add(20 * time.Second)
	payload, err := c.waitFor(deadline, func(payload map[string]any) bool {
		kind := stringValue(payload["type"])
		if kind == "LAUNCH_ERROR" {
			return true
		}
		if kind != "RECEIVER_STATUS" {
			return false
		}
		app := c.App()
		return app != nil && app.AppID == appID
	})
	if err != nil {
		return nil, err
	}
	if stringValue(payload["type"]) == "LAUNCH_ERROR" {
		return nil, fmt.Errorf("Chromecast refused the receiver: %s", stringValue(payload["reason"]))
	}
	app := c.App()
	if app == nil {
		return nil, errors.New("Chromecast did not start the media receiver")
	}
	return app, nil
}

func (c *castMessage) Load(mediaURL, contentType, title string) error {
	app := c.App()
	if app == nil {
		return errors.New("the media receiver is not running")
	}
	if contentType == "" {
		contentType = "video/mp4"
	}
	// Connect to the receiver's transport before loading media, matching the
	// official sender flow.
	_ = c.send(app.TransportID, nsConnection, map[string]any{"type": "CONNECT"})
	media := map[string]any{
		"contentId":   mediaURL,
		"contentUrl":  mediaURL,
		"streamType":  "LIVE",
		"contentType": contentType,
	}
	if title != "" {
		media["metadata"] = map[string]any{"metadataType": 0, "title": title}
	}
	requestID, err := c.sendRequest(app.TransportID, nsMedia, map[string]any{
		"type":        "LOAD",
		"sessionId":   app.SessionID,
		"autoplay":    true,
		"currentTime": 0,
		"media":       media,
	})
	if err != nil {
		return err
	}
	deadline := time.Now().Add(20 * time.Second)
	payload, err := c.waitFor(deadline, func(payload map[string]any) bool {
		kind := stringValue(payload["type"])
		switch kind {
		case "LOAD_FAILED", "LOAD_CANCELLED", "INVALID_REQUEST":
			return true
		case "MEDIA_STATUS":
			id, ok := jsonInt(payload["requestId"])
			return ok && id == requestID
		default:
			return false
		}
	})
	if err != nil {
		return err
	}
	switch stringValue(payload["type"]) {
	case "LOAD_FAILED", "LOAD_CANCELLED", "INVALID_REQUEST":
		return fmt.Errorf("Chromecast could not play the stream: %s", stringValue(payload["type"]))
	}
	return nil
}

func (c *castMessage) waitFor(deadline time.Time, predicate func(map[string]any) bool) (map[string]any, error) {
	timer := time.NewTimer(time.Until(deadline))
	defer timer.Stop()
	for {
		select {
		case <-c.closed:
			if err := c.Err(); err != nil {
				return nil, err
			}
			return nil, io.EOF
		case payload := <-c.events:
			if predicate == nil || predicate(payload) {
				return payload, nil
			}
		case <-timer.C:
			return nil, errors.New("timed out waiting for the Chromecast")
		}
	}
}

func (c *castMessage) Stop() error {
	app := c.App()
	if app == nil {
		return nil
	}
	_, err := c.sendRequest(castReceiverID, nsReceiver, map[string]any{
		"type":      "STOP",
		"sessionId": app.SessionID,
	})
	return err
}

func (c *castMessage) sendRequest(destination, namespace string, payload map[string]any) (int, error) {
	c.mu.Lock()
	c.request++
	id := c.request
	c.mu.Unlock()
	payload = cloneMap(payload)
	payload["requestId"] = id
	return id, c.send(destination, namespace, payload)
}

func (c *castMessage) send(destination, namespace string, payload map[string]any) error {
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	message := encodeCastMessage(castSenderID, destination, namespace, string(data))
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	_ = c.conn.SetWriteDeadline(time.Now().Add(castWriteTimeout))
	frame := make([]byte, 4+len(message))
	binary.BigEndian.PutUint32(frame[:4], uint32(len(message)))
	copy(frame[4:], message)
	_, err = c.conn.Write(frame)
	return err
}

func (c *castMessage) readMessage() (castPayload, error) {
	_ = c.conn.SetReadDeadline(time.Now().Add(castReadTimeout))
	var header [4]byte
	if _, err := io.ReadFull(c.reader, header[:]); err != nil {
		return castPayload{}, err
	}
	size := binary.BigEndian.Uint32(header[:])
	if size == 0 || size > castMaxMessage {
		return castPayload{}, fmt.Errorf("Chromecast sent an invalid message size %d", size)
	}
	body := make([]byte, size)
	if _, err := io.ReadFull(c.reader, body); err != nil {
		return castPayload{}, err
	}
	return decodeCastMessage(body)
}

func encodeCastMessage(source, destination, namespace, payload string) []byte {
	out := make([]byte, 0, 64+len(payload))
	out = appendVarint(out, 1<<3) // field 1, varint
	out = appendVarint(out, 0)    // protocol_version = CASTV2_1_0
	out = appendStringField(out, 2, source)
	out = appendStringField(out, 3, destination)
	out = appendStringField(out, 4, namespace)
	out = appendVarint(out, 5<<3) // field 5, varint
	out = appendVarint(out, 0)    // payload_type = STRING
	out = appendStringField(out, 6, payload)
	return out
}

func decodeCastMessage(data []byte) (castPayload, error) {
	var result castPayload
	for len(data) > 0 {
		key, n, err := readVarint(data)
		if err != nil {
			return result, err
		}
		data = data[n:]
		field, wire := key>>3, key&7
		switch wire {
		case 0:
			_, n, err := readVarint(data)
			if err != nil {
				return result, err
			}
			data = data[n:]
		case 2:
			length, n, err := readVarint(data)
			if err != nil {
				return result, err
			}
			data = data[n:]
			if int(length) > len(data) {
				return result, io.ErrUnexpectedEOF
			}
			value := data[:length]
			data = data[length:]
			switch field {
			case 2:
				result.Source = string(value)
			case 3:
				result.Destination = string(value)
			case 4:
				result.Namespace = string(value)
			case 6:
				if err := json.Unmarshal(value, &result.Payload); err != nil {
					result.Payload = map[string]any{}
				}
			}
		default:
			return result, fmt.Errorf("unsupported protobuf wire type %d", wire)
		}
	}
	if result.Payload == nil {
		result.Payload = map[string]any{}
	}
	return result, nil
}

func appendVarint(out []byte, value uint64) []byte {
	for value >= 0x80 {
		out = append(out, byte(value)|0x80)
		value >>= 7
	}
	return append(out, byte(value))
}

func readVarint(data []byte) (uint64, int, error) {
	var value uint64
	var shift uint
	for i, b := range data {
		if i >= 10 {
			return 0, 0, errors.New("varint overflow")
		}
		value |= uint64(b&0x7f) << shift
		if b&0x80 == 0 {
			return value, i + 1, nil
		}
		shift += 7
	}
	return 0, 0, io.ErrUnexpectedEOF
}

func appendStringField(out []byte, field int, value string) []byte {
	out = appendVarint(out, uint64(field<<3|2))
	out = appendVarint(out, uint64(len(value)))
	return append(out, value...)
}

func stringValue(value any) string {
	if text, ok := value.(string); ok {
		return text
	}
	return ""
}

func boolValue(value any) bool {
	flag, _ := value.(bool)
	return flag
}

func jsonInt(value any) (int, bool) {
	switch number := value.(type) {
	case float64:
		return int(number), true
	case int:
		return number, true
	case json.Number:
		parsed, err := number.Int64()
		return int(parsed), err == nil
	default:
		return 0, false
	}
}

func cloneMap(input map[string]any) map[string]any {
	out := make(map[string]any, len(input)+1)
	for key, value := range input {
		out[key] = value
	}
	return out
}
