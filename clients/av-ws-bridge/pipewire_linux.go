//go:build linux

package main

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
)

type pipeWireTransport struct {
	cmd       *exec.Cmd
	stdout    io.ReadCloser
	reader    *io.PipeReader
	writer    *io.PipeWriter
	source    string
	stopCh    chan struct{}
	closeOnce sync.Once
}

func (p *pipeWireTransport) Read(buffer []byte) (int, error) {
	return p.reader.Read(buffer)
}

func (p *pipeWireTransport) Write(_ []byte) (int, error) {
	return 0, fmt.Errorf("PipeWire MIDI source %s is read-only; use an ALSA or TCP MIDI transport for output", p.source)
}

func (p *pipeWireTransport) Close() error {
	var err error
	p.closeOnce.Do(func() {
		close(p.stopCh)
		_ = p.reader.Close()
		_ = p.writer.Close()
		if p.cmd.Process != nil {
			_ = p.cmd.Process.Kill()
		}
		if p.stdout != nil {
			_ = p.stdout.Close()
		}
	})
	return err
}

func (p *pipeWireTransport) Description() string {
	return "pipewire:" + p.source
}

func parsePipeWireSources(output string) []string {
	sources := make([]string, 0)
	seen := make(map[string]bool)
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || seen[line] {
			continue
		}
		if strings.Contains(line, "Midi-Bridge:") && strings.HasSuffix(line, "(capture)") {
			seen[line] = true
			sources = append(sources, line)
		}
	}
	return sources
}

func pipeWireSources() []string {
	output, err := exec.Command("pw-link", "-o").Output()
	if err != nil {
		return nil
	}
	return parsePipeWireSources(string(output))
}

type alsaPort struct {
	client     int
	port       int
	clientName string
	portName   string
}

var (
	alsaClientPattern = regexp.MustCompile(`^client\s+(\d+):\s+'([^']*)'`)
	alsaPortPattern   = regexp.MustCompile(`^\s+(\d+)\s+'([^']*)'\s*$`)
)

func parseAconnect(output string) []alsaPort {
	ports := make([]alsaPort, 0)
	client := 0
	clientName := ""
	for _, line := range strings.Split(output, "\n") {
		if match := alsaClientPattern.FindStringSubmatch(line); match != nil {
			client, _ = strconv.Atoi(match[1])
			clientName = match[2]
			continue
		}
		if match := alsaPortPattern.FindStringSubmatch(line); match != nil && clientName != "" {
			port, _ := strconv.Atoi(match[1])
			ports = append(ports, alsaPort{
				client:     client,
				port:       port,
				clientName: clientName,
				portName:   match[2],
			})
		}
	}
	return ports
}

func resolvePipeWireAlsaPort(source string) (alsaPort, bool) {
	rest := strings.TrimPrefix(source, "Midi-Bridge:")
	rest = strings.TrimSuffix(rest, " (capture)")
	parts := strings.SplitN(rest, ": ", 2)
	if len(parts) != 2 {
		return alsaPort{}, false
	}
	clientName := strings.TrimSpace(parts[0])
	portName := strings.TrimSpace(parts[1])
	if clientName == "" || portName == "" {
		return alsaPort{}, false
	}
	output, err := exec.Command("aconnect", "-l").Output()
	if err != nil {
		return alsaPort{}, false
	}
	for _, port := range parseAconnect(string(output)) {
		if !strings.EqualFold(port.clientName, clientName) {
			continue
		}
		expected := clientName + " " + portName
		if strings.EqualFold(port.portName, expected) ||
			strings.EqualFold(port.portName, portName) ||
			strings.HasSuffix(strings.ToLower(port.portName), " "+strings.ToLower(portName)) {
			return port, true
		}
	}
	return alsaPort{}, false
}

func preferredPipeWireSource() string {
	sources := pipeWireSources()
	first := ""
	for _, source := range sources {
		lower := strings.ToLower(source)
		if strings.Contains(lower, "midi through") {
			continue
		}
		if strings.Contains(lower, "bluetooth") || strings.Contains(lower, "pedal") {
			return source
		}
		if first == "" {
			first = source
		}
	}
	return first
}

func pipeWireDevices() []MidiDevice {
	devices := make([]MidiDevice, 0)
	for _, source := range pipeWireSources() {
		if _, ok := resolvePipeWireAlsaPort(source); !ok {
			continue
		}
		label := strings.TrimSuffix(source, " (capture)")
		devices = append(devices, MidiDevice{
			Label: "PipeWire: " + label,
			Spec:  "pipewire:" + source,
		})
	}
	return devices
}

var (
	aseqNoteOn          = regexp.MustCompile(`Note on\s+(\d+),\s+note\s+(\d+),\s+velocity\s+(\d+)`)
	aseqNoteOff         = regexp.MustCompile(`Note off\s+(\d+),\s+note\s+(\d+),\s+velocity\s+(\d+)`)
	aseqController      = regexp.MustCompile(`Control change\s+(\d+),\s+controller\s+(\d+),\s+value\s+(\d+)`)
	aseqProgram         = regexp.MustCompile(`Program change\s+(\d+),\s+program\s+(\d+)`)
	aseqPitchBend       = regexp.MustCompile(`Pitch bend\s+(\d+),\s+value\s+(-?\d+)`)
	aseqChannelPressure = regexp.MustCompile(`Channel aftertouch\s+(\d+),\s+value\s+(\d+)`)
	aseqPolyPressure    = regexp.MustCompile(`Polyphonic aftertouch\s+(\d+),\s+note\s+(\d+),\s+value\s+(\d+)`)
	aseqSysEx           = regexp.MustCompile(`System exclusive\s+([0-9A-Fa-f ]+)`)
)

func clampByte(value int) byte {
	if value < 0 {
		return 0
	}
	if value > 255 {
		return 255
	}
	return byte(value)
}

func parseAseqDumpLine(line string) []byte {
	if match := aseqNoteOn.FindStringSubmatch(line); match != nil {
		channel, _ := strconv.Atoi(match[1])
		note, _ := strconv.Atoi(match[2])
		velocity, _ := strconv.Atoi(match[3])
		return []byte{0x90 | clampByte(channel)&0x0f, clampByte(note) & 0x7f, clampByte(velocity) & 0x7f}
	}
	if match := aseqNoteOff.FindStringSubmatch(line); match != nil {
		channel, _ := strconv.Atoi(match[1])
		note, _ := strconv.Atoi(match[2])
		velocity, _ := strconv.Atoi(match[3])
		return []byte{0x80 | clampByte(channel)&0x0f, clampByte(note) & 0x7f, clampByte(velocity) & 0x7f}
	}
	if match := aseqController.FindStringSubmatch(line); match != nil {
		channel, _ := strconv.Atoi(match[1])
		controller, _ := strconv.Atoi(match[2])
		value, _ := strconv.Atoi(match[3])
		return []byte{0xb0 | clampByte(channel)&0x0f, clampByte(controller) & 0x7f, clampByte(value) & 0x7f}
	}
	if match := aseqProgram.FindStringSubmatch(line); match != nil {
		channel, _ := strconv.Atoi(match[1])
		program, _ := strconv.Atoi(match[2])
		return []byte{0xc0 | clampByte(channel)&0x0f, clampByte(program) & 0x7f}
	}
	if match := aseqPitchBend.FindStringSubmatch(line); match != nil {
		channel, _ := strconv.Atoi(match[1])
		value, _ := strconv.Atoi(match[2])
		raw := value + 8192
		if raw < 0 {
			raw = 0
		}
		if raw > 16383 {
			raw = 16383
		}
		return []byte{0xe0 | clampByte(channel)&0x0f, byte(raw & 0x7f), byte((raw >> 7) & 0x7f)}
	}
	if match := aseqChannelPressure.FindStringSubmatch(line); match != nil {
		channel, _ := strconv.Atoi(match[1])
		value, _ := strconv.Atoi(match[2])
		return []byte{0xd0 | clampByte(channel)&0x0f, clampByte(value) & 0x7f}
	}
	if match := aseqPolyPressure.FindStringSubmatch(line); match != nil {
		channel, _ := strconv.Atoi(match[1])
		note, _ := strconv.Atoi(match[2])
		value, _ := strconv.Atoi(match[3])
		return []byte{0xa0 | clampByte(channel)&0x0f, clampByte(note) & 0x7f, clampByte(value) & 0x7f}
	}
	if match := aseqSysEx.FindStringSubmatch(line); match != nil {
		fields := strings.Fields(match[1])
		message := make([]byte, 0, len(fields))
		for _, field := range fields {
			value, err := strconv.ParseUint(field, 16, 8)
			if err != nil {
				return nil
			}
			message = append(message, byte(value))
		}
		if len(message) >= 2 && message[0] == 0xf0 && message[len(message)-1] == 0xf7 {
			return message
		}
	}
	lower := strings.ToLower(line)
	switch {
	case strings.Contains(lower, "clock"):
		return []byte{0xf8}
	case strings.Contains(lower, "start"):
		return []byte{0xfa}
	case strings.Contains(lower, "continue"):
		return []byte{0xfb}
	case strings.Contains(lower, "stop"):
		return []byte{0xfc}
	case strings.Contains(lower, "active sensing"):
		return []byte{0xfe}
	case strings.Contains(lower, "tune request"):
		return []byte{0xf6}
	case strings.Contains(lower, "reset"):
		return []byte{0xff}
	}
	return nil
}

func (p *pipeWireTransport) parseOutput() {
	defer p.writer.Close()
	scanner := bufio.NewScanner(p.stdout)
	for scanner.Scan() {
		message := parseAseqDumpLine(scanner.Text())
		if len(message) == 0 {
			continue
		}
		if _, err := p.writer.Write(message); err != nil {
			return
		}
	}
}

func openPipeWireTransport(source string) (Transport, error) {
	source = strings.TrimSpace(source)
	if source == "" {
		source = preferredPipeWireSource()
		if source == "" {
			return nil, fmt.Errorf("no PipeWire MIDI sources found; check `pw-link -o` and the PipeWire MIDI bridge")
		}
	}
	for _, tool := range []string{"pw-link", "aconnect", "aseqdump"} {
		if _, err := exec.LookPath(tool); err != nil {
			return nil, fmt.Errorf("PipeWire MIDI needs %s: %w", tool, err)
		}
	}
	port, ok := resolvePipeWireAlsaPort(source)
	if !ok {
		return nil, fmt.Errorf("could not map PipeWire MIDI source %s to an ALSA sequencer port", source)
	}

	cmd := exec.Command("aseqdump", "-p", fmt.Sprintf("%d:%d", port.client, port.port))
	cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGTERM}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start aseqdump: %w", err)
	}
	reader, writer := io.Pipe()
	transport := &pipeWireTransport{
		cmd:    cmd,
		stdout: stdout,
		reader: reader,
		writer: writer,
		source: source,
		stopCh: make(chan struct{}),
	}
	go transport.parseOutput()
	go func() {
		_ = cmd.Wait()
		if stderr.Len() > 0 {
			_ = writer.CloseWithError(fmt.Errorf("%s", strings.TrimSpace(stderr.String())))
		}
	}()
	return transport, nil
}

func pipeWireTransportSupported() bool {
	for _, tool := range []string{"pw-link", "aconnect", "aseqdump"} {
		if _, err := exec.LookPath(tool); err != nil {
			return false
		}
	}
	return true
}
