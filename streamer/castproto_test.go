package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/binary"
	"encoding/json"
	"io"
	"math/big"
	"net"
	"testing"
	"time"
)

func TestCastLaunchLoadAndStop(t *testing.T) {
	certificate := testCertificate(t)
	listener, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{certificate}})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()

	serverDone := make(chan struct{})
	go func() {
		defer close(serverDone)
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		for {
			message, err := readTestCastMessage(conn)
			if err != nil {
				return
			}
			switch stringValue(message.Payload["type"]) {
			case "LAUNCH":
				writeTestCastMessage(t, conn, nsReceiver, map[string]any{
					"type": "RECEIVER_STATUS",
					"status": map[string]any{
						"applications": []any{map[string]any{
							"appId":       castDefaultReceiverID,
							"sessionId":   "session-1",
							"transportId": "transport-1",
						}},
					},
				})
			case "LOAD":
				writeTestCastMessage(t, conn, nsMedia, map[string]any{
					"type":      "MEDIA_STATUS",
					"requestId": message.Payload["requestId"],
					"status": []any{map[string]any{
						"playerState": "PLAYING",
					}},
				})
			case "STOP":
				return
			}
		}
	}()

	client, err := dialCast(listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	app, err := client.Launch(castDefaultReceiverID)
	if err != nil {
		t.Fatal(err)
	}
	if app.SessionID != "session-1" || app.TransportID != "transport-1" {
		t.Fatalf("unexpected app: %#v", app)
	}
	if err := client.Load("http://example.test/live.mp4", "video/mp4", "Test"); err != nil {
		t.Fatal(err)
	}
	if err := client.Stop(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-serverDone:
	case <-time.After(3 * time.Second):
		t.Fatal("fake receiver did not finish")
	}
}

func readTestCastMessage(conn net.Conn) (castPayload, error) {
	var header [4]byte
	if _, err := io.ReadFull(conn, header[:]); err != nil {
		return castPayload{}, err
	}
	size := binary.BigEndian.Uint32(header[:])
	body := make([]byte, size)
	if _, err := io.ReadFull(conn, body); err != nil {
		return castPayload{}, err
	}
	return decodeCastMessage(body)
}

func writeTestCastMessage(t *testing.T, conn net.Conn, namespace string, payload map[string]any) {
	t.Helper()
	data, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	message := encodeCastMessage(castReceiverID, castSenderID, namespace, string(data))
	frame := make([]byte, 4+len(message))
	binary.BigEndian.PutUint32(frame[:4], uint32(len(message)))
	copy(frame[4:], message)
	if _, err := conn.Write(frame); err != nil {
		t.Fatal(err)
	}
}

func testCertificate(t *testing.T) tls.Certificate {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: "cast-test"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().Add(time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:     []string{"localhost"},
	}
	der, err := x509.CreateCertificate(rand.Reader, &template, &template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}
}
