package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	maxFirmwareBytes  = 64 << 20
	firmwareStepDelay = 15 * time.Millisecond
)

type FirmwareStatus struct {
	Active       bool   `json:"active"`
	File         string `json:"file,omitempty"`
	TotalBytes   int    `json:"totalBytes"`
	SentBytes    int    `json:"sentBytes"`
	Messages     int    `json:"messages"`
	SentMessages int    `json:"sentMessages"`
	StartedAt    string `json:"startedAt,omitempty"`
	FinishedAt   string `json:"finishedAt,omitempty"`
	Error        string `json:"error,omitempty"`
}

// FirmwareFormatter lets a mixer model turn a raw vendor firmware image into
// SysEx messages. Models that do not implement this only accept files that
// already contain complete SysEx messages.
type FirmwareFormatter interface {
	FirmwareMessages(data []byte) ([][]byte, error)
}

func firmwareMessageBytes(messages [][]byte) int {
	total := 0
	for _, message := range messages {
		total += len(message)
	}
	return total
}

func firmwareMessages(model Model, filename string, data []byte) ([][]byte, error) {
	if len(data) == 0 {
		return nil, errors.New("firmware file is empty")
	}
	extension := strings.ToLower(filepath.Ext(filename))
	switch extension {
	case ".syx":
		return parseSysexStream(data)
	case ".mid", ".midi":
		return parseMidiSysex(data)
	}
	if formatter, ok := model.(FirmwareFormatter); ok {
		messages, err := formatter.FirmwareMessages(data)
		if err == nil {
			return messages, nil
		}
		if !looksLikeSysex(data) {
			return nil, err
		}
	}
	if looksLikeSysex(data) {
		return parseSysexStream(data)
	}
	return nil, fmt.Errorf(
		"unsupported firmware file %q: provide a .syx or .mid file containing complete SysEx messages",
		filename,
	)
}

func looksLikeSysex(data []byte) bool {
	start := 0
	for start < len(data) {
		switch data[start] {
		case ' ', '\t', '\r', '\n', 0:
			start++
		default:
			if data[start] != 0xf0 {
				return false
			}
			for index := start + 1; index < len(data); index++ {
				if data[index] == 0xf7 {
					return true
				}
			}
			return false
		}
	}
	return false
}

func parseSysexStream(data []byte) ([][]byte, error) {
	messages := make([][]byte, 0)
	for index := 0; index < len(data); {
		for index < len(data) {
			switch data[index] {
			case ' ', '\t', '\r', '\n', 0:
				index++
				continue
			}
			break
		}
		if index >= len(data) {
			break
		}
		if data[index] != 0xf0 {
			return nil, fmt.Errorf("expected SysEx start F0 at byte %d", index)
		}
		start := index
		index++
		for index < len(data) && data[index] != 0xf7 {
			if data[index] > 0x7f {
				return nil, fmt.Errorf("invalid SysEx data byte 0x%02X at byte %d", data[index], index)
			}
			index++
		}
		if index >= len(data) {
			return nil, fmt.Errorf("unterminated SysEx message starting at byte %d", start)
		}
		index++
		messages = append(messages, append([]byte(nil), data[start:index]...))
	}
	if len(messages) == 0 {
		return nil, errors.New("no SysEx messages found")
	}
	return messages, nil
}

func parseMidiSysex(data []byte) ([][]byte, error) {
	if len(data) < 14 || string(data[:4]) != "MThd" {
		return nil, errors.New("not a standard MIDI file")
	}
	headerLength := int(binary.BigEndian.Uint32(data[4:8]))
	if headerLength < 6 || 8+headerLength > len(data) {
		return nil, errors.New("invalid MIDI header")
	}
	trackCount := int(binary.BigEndian.Uint16(data[10:12]))
	position := 8 + headerLength
	messages := make([][]byte, 0)
	for track := 0; track < trackCount; track++ {
		if position+8 > len(data) || string(data[position:position+4]) != "MTrk" {
			return nil, fmt.Errorf("invalid MIDI track %d", track+1)
		}
		length := int(binary.BigEndian.Uint32(data[position+4 : position+8]))
		start := position + 8
		end := start + length
		if length < 0 || end > len(data) {
			return nil, fmt.Errorf("truncated MIDI track %d", track+1)
		}
		trackMessages, err := parseMidiTrack(data[start:end])
		if err != nil {
			return nil, fmt.Errorf("MIDI track %d: %w", track+1, err)
		}
		messages = append(messages, trackMessages...)
		position = end
	}
	if len(messages) == 0 {
		return nil, errors.New("no SysEx messages found in MIDI file")
	}
	return messages, nil
}

func readMidiVarLen(data []byte) (int, int) {
	value := 0
	for index := 0; index < len(data) && index < 4; index++ {
		value = (value << 7) | int(data[index]&0x7f)
		if data[index]&0x80 == 0 {
			return value, index + 1
		}
	}
	return 0, 0
}

func parseMidiTrack(track []byte) ([][]byte, error) {
	messages := make([][]byte, 0)
	position := 0
	var running byte
	for position < len(track) {
		_, deltaLength := readMidiVarLen(track[position:])
		if deltaLength == 0 {
			return nil, errors.New("invalid delta time")
		}
		position += deltaLength
		if position >= len(track) {
			break
		}
		status := track[position]
		if status < 0x80 {
			if running == 0 {
				return nil, fmt.Errorf("running status without a status byte at offset %d", position)
			}
			status = running
		} else {
			position++
			if status < 0xf0 {
				running = status
			} else {
				running = 0
			}
		}
		switch status {
		case 0xff:
			if position >= len(track) {
				return nil, errors.New("truncated meta event")
			}
			position++
			length, lengthBytes := readMidiVarLen(track[position:])
			if lengthBytes == 0 {
				return nil, errors.New("invalid meta event length")
			}
			position += lengthBytes
			if position+length > len(track) {
				return nil, errors.New("truncated meta event data")
			}
			position += length
		case 0xf0, 0xf7:
			length, lengthBytes := readMidiVarLen(track[position:])
			if lengthBytes == 0 {
				return nil, errors.New("invalid SysEx event length")
			}
			position += lengthBytes
			if position+length > len(track) {
				return nil, errors.New("truncated SysEx event data")
			}
			payload := track[position : position+length]
			position += length
			switch status {
			case 0xf0:
				message := make([]byte, 0, length+2)
				message = append(message, 0xf0)
				message = append(message, payload...)
				if len(message) == 0 || message[len(message)-1] != 0xf7 {
					message = append(message, 0xf7)
				}
				messages = append(messages, message)
			case 0xf7:
				if len(payload) > 0 && payload[0] == 0xf0 {
					message := append([]byte(nil), payload...)
					if message[len(message)-1] != 0xf7 {
						message = append(message, 0xf7)
					}
					messages = append(messages, message)
				}
			}
		case 0xf1, 0xf3:
			position++
		case 0xf2:
			position += 2
		case 0xf6:
		default:
			if status >= 0xf0 {
				return nil, fmt.Errorf("unsupported MIDI system status 0x%02X", status)
			}
			length := 2
			kind := status & 0xf0
			if kind == 0xc0 || kind == 0xd0 {
				length = 1
			}
			if position+length > len(track) {
				return nil, errors.New("truncated channel event")
			}
			position += length
		}
	}
	return messages, nil
}

func (b *Bridge) firmwareStatus() FirmwareStatus {
	b.firmwareMu.Lock()
	defer b.firmwareMu.Unlock()
	return b.firmware
}

func (b *Bridge) firmwareRunning() bool {
	b.firmwareMu.Lock()
	defer b.firmwareMu.Unlock()
	return b.firmware.Active
}

func (b *Bridge) startFirmware(filename string, messages [][]byte) error {
	if len(messages) == 0 {
		return errors.New("firmware file contains no SysEx messages")
	}
	b.firmwareMu.Lock()
	if b.firmware.Active {
		b.firmwareMu.Unlock()
		return errors.New("a firmware update is already in progress")
	}
	b.firmware = FirmwareStatus{
		Active:     true,
		File:       filename,
		TotalBytes: firmwareMessageBytes(messages),
		Messages:   len(messages),
		StartedAt:  time.Now().UTC().Format(time.RFC3339),
	}
	b.firmwareMu.Unlock()
	b.broadcastFirmware()
	go b.runFirmware(messages)
	return nil
}

func (b *Bridge) runFirmware(messages [][]byte) {
	for index, message := range messages {
		if err := b.writeMIDI(message); err != nil {
			b.finishFirmware(err)
			return
		}
		b.firmwareMu.Lock()
		b.firmware.SentBytes += len(message)
		b.firmware.SentMessages = index + 1
		b.firmwareMu.Unlock()
		b.broadcastFirmware()
		if index < len(messages)-1 {
			time.Sleep(firmwareStepDelay)
		}
	}
	b.finishFirmware(nil)
}

func (b *Bridge) finishFirmware(err error) {
	b.firmwareMu.Lock()
	b.firmware.Active = false
	b.firmware.FinishedAt = time.Now().UTC().Format(time.RFC3339)
	if err != nil {
		b.firmware.Error = err.Error()
	}
	b.firmwareMu.Unlock()
	b.broadcastFirmware()
}

func (b *Bridge) sendFirmwareFile(filename string) error {
	if !b.isConnected() {
		config := b.deviceConfig()
		if err := b.connectTransport(config.MIDI, config.Baud); err != nil {
			return err
		}
	}
	data, err := os.ReadFile(filename)
	if err != nil {
		return err
	}
	messages, err := firmwareMessages(b.model, filename, data)
	if err != nil {
		return err
	}
	if err := b.startFirmware(filepath.Base(filename), messages); err != nil {
		return err
	}
	for b.firmwareRunning() {
		time.Sleep(100 * time.Millisecond)
	}
	status := b.firmwareStatus()
	if status.Error != "" {
		return errors.New(status.Error)
	}
	return nil
}

func (b *Bridge) broadcastFirmware() {
	payload, err := json.Marshal(map[string]any{
		"type":     "firmware",
		"firmware": b.firmwareStatus(),
	})
	if err == nil {
		b.broadcast(payload)
	}
}

func (b *Bridge) firmwareAuthorized(r *http.Request, token string) bool {
	if token == "" {
		return true
	}
	if r.URL.Query().Get("token") == token {
		return true
	}
	return r.Header.Get("X-Bridge-Token") == token
}

func (b *Bridge) handleFirmwarePage(w http.ResponseWriter, r *http.Request, token string) {
	if !b.firmwareAuthorized(r, token) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	switch r.Method {
	case http.MethodGet:
		w.Header().Set("content-type", "text/html; charset=utf-8")
		page := strings.ReplaceAll(firmwarePageHTML, "{{MODEL}}", html.EscapeString(b.model.Description()))
		page = strings.ReplaceAll(page, "{{DEVICE}}", html.EscapeString(b.id))
		_, _ = io.WriteString(w, page)
	case http.MethodPost:
		b.handleFirmwareUpload(w, r)
	default:
		w.Header().Set("allow", "GET, POST")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (b *Bridge) handleFirmwareUpload(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxFirmwareBytes+1)
	if err := r.ParseMultipartForm(maxFirmwareBytes); err != nil {
		writeFirmwareError(w, http.StatusBadRequest, "could not read firmware upload: "+err.Error())
		return
	}
	file, header, err := r.FormFile("firmware")
	if err != nil {
		writeFirmwareError(w, http.StatusBadRequest, "choose a firmware file to send")
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxFirmwareBytes+1))
	if err != nil {
		writeFirmwareError(w, http.StatusBadRequest, "could not read firmware file: "+err.Error())
		return
	}
	if len(data) > maxFirmwareBytes {
		writeFirmwareError(w, http.StatusBadRequest, "firmware file is larger than 64 MiB")
		return
	}
	messages, err := firmwareMessages(b.model, header.Filename, data)
	if err != nil {
		writeFirmwareError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := b.startFirmware(header.Filename, messages); err != nil {
		writeFirmwareError(w, http.StatusConflict, err.Error())
		return
	}
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":       true,
		"firmware": b.firmwareStatus(),
	})
}

func (b *Bridge) handleFirmwareStatus(w http.ResponseWriter, r *http.Request, token string) {
	if !b.firmwareAuthorized(r, token) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"firmware": b.firmwareStatus(),
	})
}

func writeFirmwareError(w http.ResponseWriter, status int, message string) {
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}

const firmwarePageHTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AV-WS-Bridge firmware</title>
<style>
:root { color-scheme: dark; font-family: system-ui, sans-serif; }
body { margin: 0; background: #0b1220; color: #e6edf6; }
main { max-width: 720px; margin: 40px auto; padding: 0 20px; }
h1 { font-size: 1.5rem; margin: 0 0 8px; }
p { color: #9fb0c8; }
.panel { background: #111b2e; border: 1px solid #24344f; border-radius: 12px; padding: 20px; margin-top: 20px; }
input[type=file] { width: 100%; padding: 14px; border: 1px dashed #4cc2ff; border-radius: 8px; background: #0b1220; color: #e6edf6; box-sizing: border-box; }
button { margin-top: 16px; padding: 10px 18px; border: 0; border-radius: 8px; background: #4cc2ff; color: #06101c; font-weight: 600; cursor: pointer; }
button:disabled { opacity: .5; cursor: default; }
progress { width: 100%; height: 18px; margin-top: 16px; }
pre { white-space: pre-wrap; color: #9fb0c8; }
.warn { color: #fbbf24; }
</style>
</head>
<body>
<main>
<h1>AV-WS-Bridge firmware</h1>
<p>Device: {{DEVICE}} · Connected model: {{MODEL}}</p>
<div class="panel">
<form id="form">
<input id="file" name="firmware" type="file" accept=".syx,.mid,.midi,.bin" required>
<button id="send" type="submit">Send firmware over SysEx</button>
</form>
<progress id="progress" value="0" max="100" hidden></progress>
<pre id="status">Choose a .syx or .mid firmware file.</pre>
</div>
<p class="warn">Do not power off the mixer while messages are being sent.</p>
</main>
<script>
const source = new URLSearchParams(location.search);
const token = source.get('token') || '';
const device = source.get('device') || '';
const queryParams = new URLSearchParams();
if (device) queryParams.set('device', device);
if (token) queryParams.set('token', token);
const query = queryParams.toString() ? '?' + queryParams.toString() : '';
const form = document.getElementById('form');
const send = document.getElementById('send');
const file = document.getElementById('file');
const progress = document.getElementById('progress');
const status = document.getElementById('status');

function render(firmware) {
  if (!firmware) return;
  const total = firmware.totalBytes || 0;
  const sent = firmware.sentBytes || 0;
  const percent = total > 0 ? Math.min(100, Math.round(sent * 100 / total)) : 0;
  progress.hidden = !firmware.active;
  progress.value = percent;
  if (firmware.active) {
    status.textContent = 'Sending ' + (firmware.file || 'firmware') + ' — ' + percent + '% (' + (firmware.sentMessages || 0) + '/' + (firmware.messages || 0) + ' messages)';
  } else if (firmware.error) {
    status.textContent = 'Firmware update failed: ' + firmware.error;
  } else if (firmware.finishedAt) {
    status.textContent = 'Firmware sent: ' + (firmware.file || '') + ' (' + (firmware.messages || 0) + ' SysEx messages).';
  }
}

async function poll() {
  try {
    const response = await fetch('/firmware/status' + query, { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    render(data.firmware);
  } catch (_) {}
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!file.files.length || !file.files[0]) return;
  send.disabled = true;
  status.textContent = 'Uploading ' + file.files[0].name + '…';
  const body = new FormData();
  body.append('firmware', file.files[0]);
  try {
    const response = await fetch('/firmware' + query, { method: 'POST', body });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Firmware upload failed');
    render(data.firmware);
    status.textContent = 'Sending ' + file.files[0].name + ' over SysEx…';
  } catch (error) {
    status.textContent = 'Firmware update failed: ' + error.message;
  } finally {
    send.disabled = false;
    poll();
  }
});

poll();
setInterval(poll, 1000);
</script>
</body>
</html>
`
