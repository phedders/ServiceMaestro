package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type castStartRequest struct {
	OutputID   string `json:"outputId"`
	Host       string `json:"host"`
	Name       string `json:"name,omitempty"`
	Audio      *bool  `json:"audio,omitempty"`
	Resolution string `json:"resolution,omitempty"`
	FPS        int    `json:"fps,omitempty"`
}

type castStopRequest struct {
	OutputID string `json:"outputId"`
	Host     string `json:"host,omitempty"`
}

type castStatus struct {
	OutputID  string `json:"outputId"`
	Host      string `json:"host"`
	Name      string `json:"name,omitempty"`
	State     string `json:"state"`
	Error     string `json:"error,omitempty"`
	StreamURL string `json:"streamUrl,omitempty"`
	Audio     bool   `json:"audio"`
	Frames    uint64 `json:"frames"`
}

type castSession struct {
	manager      *Manager
	outputID     string
	label        string
	baseURL      string
	displayToken string
	host         string
	name         string
	audio        bool
	width        int
	height       int
	fps          int
	streamToken  string
	streamURL    string
	hub          *mp4Hub
	ctx          context.Context
	cancel       context.CancelFunc
	done         chan struct{}

	mu      sync.Mutex
	state   string
	err     string
	frames  uint64
	encoder *castEncoder
	client  *castMessage
	sink    *pulseSink
}

func (s *castSession) setState(state, message string) {
	s.mu.Lock()
	s.state = state
	if message != "" {
		s.err = message
	}
	s.mu.Unlock()
}

func (s *castSession) setError(err error) {
	if err == nil {
		return
	}
	if errors.Is(err, context.Canceled) {
		return
	}
	s.mu.Lock()
	if s.ctx.Err() != nil {
		s.mu.Unlock()
		return
	}
	s.state = "error"
	s.err = err.Error()
	s.mu.Unlock()
	s.cancel()
}

func (s *castSession) status() castStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	return castStatus{
		OutputID:  s.outputID,
		Host:      s.host,
		Name:      s.name,
		State:     s.state,
		Error:     s.err,
		StreamURL: s.streamURL,
		Audio:     s.audio,
		Frames:    s.frames,
	}
}

func (s *castSession) run() {
	defer close(s.done)
	defer s.cleanup()
	s.setState("starting", "")

	if s.audio {
		sink, err := newPulseSink(s.ctx)
		if err != nil {
			s.setError(err)
			return
		}
		s.sink = sink
	}

	s.hub = newMP4Hub(s.streamToken)
	s.manager.registerCastStream(s.streamToken, s)

	encoder, err := startCastEncoder(s.ctx, s.sink, s.width, s.height, s.fps, s.hub)
	if err != nil {
		s.setError(err)
		return
	}
	s.encoder = encoder

	captureCtx, captureCancel := context.WithCancel(s.ctx)
	defer captureCancel()
	go func() {
		err := captureCastFrames(captureCtx, castCaptureConfig{
			outputID:  s.outputID,
			baseURL:   s.baseURL,
			token:     s.displayToken,
			width:     s.width,
			height:    s.height,
			fps:       s.fps,
			audio:     s.audio,
			pulseSink: sinkName(s.sink),
			encoder:   encoder,
			chromium:  s.manager.chromium,
			onFrame: func() {
				s.mu.Lock()
				s.frames++
				s.mu.Unlock()
			},
		})
		if err != nil {
			s.setError(err)
		}
	}()

	select {
	case <-s.hub.Ready():
		log.Printf("cast: output %s stream ready at %dx%d @ %d fps", s.outputID, s.width, s.height, s.fps)
	case err := <-encoder.done:
		s.setError(encoderError(err, encoder))
		return
	case <-time.After(20 * time.Second):
		s.setError(fmt.Errorf("timed out waiting for the cast stream: %s", encoder.Error()))
		return
	case <-s.ctx.Done():
		return
	}

	s.setState("connecting", "")
	client, err := dialCast(s.host)
	if err != nil {
		s.setError(err)
		return
	}
	s.client = client
	app, err := client.Launch(castDefaultReceiverID)
	if err != nil {
		s.setError(err)
		return
	}
	_ = app
	title := s.name
	if title == "" {
		title = s.label
	}
	if err := client.Load(s.streamURL, "video/mp4", title); err != nil {
		s.setError(err)
		return
	}
	s.setState("playing", "")

	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-s.ctx.Done():
			return
		case <-client.Done():
			if err := client.Err(); err != nil {
				s.setError(err)
			}
			return
		case err := <-encoder.done:
			s.setError(encoderError(err, encoder))
			return
		case <-ticker.C:
			media := client.Media()
			if media.PlayerState == "IDLE" && media.IdleReason != "" {
				s.setError(fmt.Errorf("Chromecast playback ended: %s", media.IdleReason))
				return
			}
		}
	}
}

func encoderError(err error, encoder *castEncoder) error {
	if err == nil {
		err = errors.New("the cast encoder stopped")
	}
	if detail := encoder.Error(); detail != "" {
		return fmt.Errorf("%w: %s", err, detail)
	}
	return err
}

func sinkName(sink *pulseSink) string {
	if sink == nil {
		return ""
	}
	return sink.name
}

func (s *castSession) cleanup() {
	if s.client != nil {
		_ = s.client.Stop()
		_ = s.client.Close()
	}
	if s.encoder != nil {
		s.encoder.Close()
	}
	if s.hub != nil {
		s.hub.Close()
	}
	if s.sink != nil {
		s.sink.Close()
	}
	if s.streamToken != "" {
		s.manager.unregisterCastStream(s.streamToken)
	}
	s.mu.Lock()
	if s.state != "error" {
		s.state = "stopped"
	}
	s.mu.Unlock()
}

func (s *castSession) stop() {
	s.cancel()
}

func (m *Manager) registerCastStream(token string, session *castSession) {
	m.castMu.Lock()
	defer m.castMu.Unlock()
	if m.castStreams == nil {
		m.castStreams = map[string]*castSession{}
	}
	m.castStreams[token] = session
}

func (m *Manager) unregisterCastStream(token string) {
	m.castMu.Lock()
	defer m.castMu.Unlock()
	delete(m.castStreams, token)
}

func (m *Manager) ServeCastStream(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/cast/stream/")
	token := strings.TrimSuffix(path, ".mp4")
	if token == "" || token == path {
		http.NotFound(w, r)
		return
	}
	m.castMu.Lock()
	session := m.castStreams[token]
	m.castMu.Unlock()
	if session == nil || session.hub == nil {
		http.NotFound(w, r)
		return
	}
	session.hub.ServeHTTP(w, r)
}

func (m *Manager) StartCast(request castStartRequest) (castStatus, error) {
	outputID := strings.TrimSpace(request.OutputID)
	if outputID == "" {
		return castStatus{}, errors.New("choose an output to cast")
	}
	host, err := normalizeCastHost(request.Host)
	if err != nil {
		return castStatus{}, err
	}
	m.mu.Lock()
	runtime := m.outputs[outputID]
	m.mu.Unlock()
	if runtime == nil {
		return castStatus{}, fmt.Errorf("output %q is not available to the streamer", outputID)
	}
	label, baseURL, token := runtime.castInfo()
	if baseURL == "" || token == "" {
		return castStatus{}, errors.New("the output display URL is not configured")
	}
	if err := castAdvertiseError(); err != nil {
		return castStatus{}, err
	}

	key := outputID + "|" + host
	m.castMu.Lock()
	if m.casts == nil {
		m.casts = map[string]*castSession{}
	}
	if existing := m.casts[key]; existing != nil {
		status := existing.status()
		if status.State != "error" && status.State != "stopped" {
			m.castMu.Unlock()
			return status, nil
		}
		delete(m.casts, key)
		existing.stop()
	}
	audio := true
	if request.Audio != nil {
		audio = *request.Audio
	}
	resolution := strings.TrimSpace(request.Resolution)
	width, height, ok := parseResolution(resolution)
	if !ok {
		width, height = 1920, 1080
		resolution = fmt.Sprintf("%dx%d", width, height)
	}
	fps := request.FPS
	if fps <= 0 || fps > 60 {
		fps = 30
	}
	ctx, cancel := context.WithCancel(context.Background())
	session := &castSession{
		manager:      m,
		outputID:     outputID,
		label:        label,
		baseURL:      baseURL,
		displayToken: token,
		host:         host,
		name:         strings.TrimSpace(request.Name),
		audio:        audio,
		width:        width,
		height:       height,
		fps:          fps,
		streamToken:  randomToken(16),
		ctx:          ctx,
		cancel:       cancel,
		done:         make(chan struct{}),
		state:        "starting",
	}
	session.streamURL = fmt.Sprintf("%s/cast/stream/%s.mp4", m.castBaseURL(host), session.streamToken)
	m.casts[key] = session
	m.castMu.Unlock()

	log.Printf("cast: starting output %s to %s (%s, audio=%t)", outputID, host, resolution, audio)
	go session.run()
	return session.status(), nil
}

func (m *Manager) StopCast(request castStopRequest) bool {
	outputID := strings.TrimSpace(request.OutputID)
	host := strings.TrimSpace(request.Host)
	normalized := ""
	if host != "" {
		value, err := normalizeCastHost(host)
		if err != nil {
			return false
		}
		normalized = value
	}
	m.castMu.Lock()
	sessions := make([]*castSession, 0)
	for key, session := range m.casts {
		if session.outputID != outputID {
			continue
		}
		if normalized != "" && session.host != normalized {
			continue
		}
		delete(m.casts, key)
		sessions = append(sessions, session)
	}
	m.castMu.Unlock()
	for _, session := range sessions {
		session.stop()
	}
	if len(sessions) > 0 {
		log.Printf("cast: stopping %d session(s) for output %s", len(sessions), outputID)
	}
	return len(sessions) > 0
}

func (m *Manager) stopAllCasts() {
	m.castMu.Lock()
	sessions := make([]*castSession, 0, len(m.casts))
	for key, session := range m.casts {
		delete(m.casts, key)
		sessions = append(sessions, session)
	}
	m.castMu.Unlock()
	for _, session := range sessions {
		session.stop()
	}
}

func (m *Manager) stopCastsForOutput(outputID string) {
	m.castMu.Lock()
	sessions := make([]*castSession, 0)
	for key, session := range m.casts {
		if session.outputID == outputID {
			delete(m.casts, key)
			sessions = append(sessions, session)
		}
	}
	m.castMu.Unlock()
	for _, session := range sessions {
		session.stop()
	}
}

func (m *Manager) CastStatuses() []castStatus {
	m.castMu.Lock()
	sessions := make([]*castSession, 0, len(m.casts))
	for _, session := range m.casts {
		sessions = append(sessions, session)
	}
	m.castMu.Unlock()
	result := make([]castStatus, 0, len(sessions))
	for _, session := range sessions {
		result = append(result, session.status())
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].OutputID == result[j].OutputID {
			return result[i].Host < result[j].Host
		}
		return result[i].OutputID < result[j].OutputID
	})
	return result
}

func castAdvertiseError() error {
	if strings.TrimSpace(os.Getenv("SM_STREAMER_ADVERTISE_URL")) != "" {
		return nil
	}
	addr := envOr("SM_STREAMER_ADDR", "127.0.0.1:47990")
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		host = addr
	}
	host = strings.Trim(host, "[]")
	if host == "127.0.0.1" || host == "localhost" || host == "::1" {
		return errors.New("the streamer is only listening on loopback; set SM_STREAMER_ADDR=0.0.0.0:47990 or SM_STREAMER_ADVERTISE_URL so the Chromecast can fetch the stream")
	}
	return nil
}

func (m *Manager) castBaseURL(host string) string {
	if value := strings.TrimSpace(os.Getenv("SM_STREAMER_ADVERTISE_URL")); value != "" {
		return strings.TrimRight(value, "/")
	}
	port := 47990
	if addr := strings.TrimSpace(os.Getenv("SM_STREAMER_ADDR")); addr != "" {
		if _, value, err := net.SplitHostPort(addr); err == nil {
			if parsed, err := strconv.Atoi(value); err == nil {
				port = parsed
			}
		}
	}
	ip := localIPFor(host)
	if ip == "" {
		ip = "127.0.0.1"
	}
	return "http://" + net.JoinHostPort(ip, strconv.Itoa(port))
}

func localIPFor(remote string) string {
	host := castHostOnly(remote)
	if host == "" {
		return ""
	}
	conn, err := net.DialTimeout("udp", net.JoinHostPort(host, strconv.Itoa(castPort)), time.Second)
	if err != nil {
		return ""
	}
	defer conn.Close()
	if addr, ok := conn.LocalAddr().(*net.UDPAddr); ok {
		return addr.IP.String()
	}
	return ""
}
