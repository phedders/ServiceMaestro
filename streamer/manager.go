package main

import (
	"fmt"
	"log"
	"sort"
	"strconv"
	"strings"
	"sync"
)

type Manager struct {
	mu        sync.Mutex
	chromium  string
	outputs   map[string]*outputRuntime
	suspended bool

	castMu      sync.Mutex
	casts       map[string]*castSession
	castStreams map[string]*castSession
}

func NewManager(chromium string) *Manager {
	return &Manager{chromium: chromium, outputs: map[string]*outputRuntime{}}
}

func (m *Manager) Apply(cfg Config) {
	m.mu.Lock()
	m.suspended = false
	desired := map[string]*outputRuntime{}
	for _, output := range cfg.Outputs {
		id := strings.TrimSpace(output.ID)
		if id == "" {
			continue
		}
		rt := m.outputs[id]
		if rt == nil {
			rt = &outputRuntime{
				manager: m,
				id:      id,
				workers: map[string]*captureWorker{},
			}
		}
		rt.mu.Lock()
		rt.label = output.Label
		rt.baseURL = strings.TrimRight(cfg.DisplayBaseURL, "/")
		rt.token = cfg.DisplayToken
		rt.settings = output
		rt.mu.Unlock()
		desired[id] = rt
	}
	for id, rt := range m.outputs {
		if desired[id] == nil {
			rt.Close()
			m.stopCastsForOutput(id)
		}
	}
	m.outputs = desired
	m.mu.Unlock()

	for _, output := range cfg.Outputs {
		if rt := desired[strings.TrimSpace(output.ID)]; rt != nil {
			rt.Reconcile()
		}
	}
}

func (m *Manager) Suspend() {
	m.mu.Lock()
	m.suspended = true
	outputs := make([]*outputRuntime, 0, len(m.outputs))
	for _, output := range m.outputs {
		outputs = append(outputs, output)
	}
	m.mu.Unlock()
	for _, output := range outputs {
		output.suspend()
	}
	m.stopAllCasts()
}

func (m *Manager) Status() StatusResponse {
	m.mu.Lock()
	runtimes := make([]*outputRuntime, 0, len(m.outputs))
	for _, output := range m.outputs {
		runtimes = append(runtimes, output)
	}
	m.mu.Unlock()

	workers := make([]WorkerStatus, 0)
	for _, output := range runtimes {
		workers = append(workers, output.Snapshot()...)
	}
	sort.Slice(workers, func(a, b int) bool {
		if workers[a].Output == workers[b].Output {
			return workers[a].Resolution < workers[b].Resolution
		}
		return workers[a].Output < workers[b].Output
	})
	return StatusResponse{
		Version: version,
		NDI:     ndiSupported(),
		Workers: workers,
		Casts:   m.CastStatuses(),
	}
}

type outputRuntime struct {
	manager *Manager

	mu       sync.Mutex
	id       string
	label    string
	baseURL  string
	token    string
	settings OutputStream
	workers  map[string]*captureWorker
	teleport *teleportHub
	closed   bool
}

// castInfo returns the display URL and token used by the Chromecast sender.
func (r *outputRuntime) castInfo() (string, string, string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.label, r.baseURL, r.token
}

func (r *outputRuntime) Reconcile() {
	r.mu.Lock()
	if r.closed || r.manager.suspended {
		r.mu.Unlock()
		return
	}
	settings := r.settings.Stream
	label := r.label
	r.mu.Unlock()

	sourceName := settings.NDI.SourceName
	if sourceName == nil || strings.TrimSpace(*sourceName) == "" {
		value := strings.TrimSpace(label)
		if value == "" {
			value = r.id
		}
		sourceName = &value
	}

	// Teleport listener: keep it up while enabled, even with no receivers, so
	// OBS can connect and wake the capture worker.
	r.mu.Lock()
	wantTeleport := settings.Teleport.Enabled && settings.Teleport.Port > 0
	if r.teleport != nil {
		currentPort := r.teleport.Port()
		if !wantTeleport || currentPort != settings.Teleport.Port {
			log.Printf("output %s: closing teleport listener on TCP %d", r.id, currentPort)
			r.teleport.Close()
			r.teleport = nil
		}
	}
	if wantTeleport && r.teleport == nil {
		hub, err := newTeleportHub(settings.Teleport.Port, r.Reconcile)
		if err != nil {
			log.Printf("output %s: teleport listener failed: %v", r.id, err)
		} else {
			r.teleport = hub
			log.Printf("output %s: teleport listening on TCP %d", r.id, settings.Teleport.Port)
		}
	}
	hub := r.teleport
	clients := 0
	if hub != nil {
		clients = hub.Clients()
	}
	r.mu.Unlock()

	desired := map[string]desiredWorker{}
	if settings.NDI.Enabled {
		for _, resolution := range settings.NDI.Resolutions {
			width, height, ok := parseResolution(resolution)
			if !ok {
				continue
			}
			name := *sourceName
			if len(settings.NDI.Resolutions) > 1 {
				name = fmt.Sprintf("%s (%dx%d)", name, width, height)
			}
			desired[resolution] = desiredWorker{
				resolution:       resolution,
				ndi:              true,
				ndiName:          name,
				ndiFormat:        settings.NDI.Format,
				ndiTransport:     settings.NDI.Transport,
				ndiProtocol:      settings.NDI.Protocol,
				ndiMulticastAddr: valueOrEmpty(settings.NDI.MulticastAddress),
				quality:          70,
			}
		}
	}
	if wantTeleport && clients > 0 {
		resolution := settings.Teleport.Resolution
		width, height, ok := parseResolution(resolution)
		if ok {
			entry := desired[resolution]
			entry.resolution = resolution
			entry.teleport = true
			entry.teleportHub = hub
			entry.quality = settings.Teleport.Quality
			entry.width = width
			entry.height = height
			desired[resolution] = entry
		}
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return
	}
	for resolution, worker := range r.workers {
		next, keep := desired[resolution]
		if !keep || worker.Signature() != signature(next) {
			log.Printf("output %s: stopping capture %s", r.id, resolution)
			worker.Stop()
			delete(r.workers, resolution)
		}
	}
	for resolution, entry := range desired {
		if worker := r.workers[resolution]; worker != nil {
			continue
		}
		width, height, ok := parseResolution(resolution)
		if !ok {
			continue
		}
		worker := newCaptureWorker(captureConfig{
			outputID:         r.id,
			label:            r.label,
			baseURL:          r.baseURL,
			token:            r.token,
			resolution:       resolution,
			width:            width,
			height:           height,
			chromium:         r.manager.chromium,
			ndi:              entry.ndi,
			ndiName:          entry.ndiName,
			ndiFormat:        entry.ndiFormat,
			ndiTransport:     entry.ndiTransport,
			ndiProtocol:      entry.ndiProtocol,
			ndiMulticastAddr: entry.ndiMulticastAddr,
			teleport:         entry.teleport,
			hub:              entry.teleportHub,
			quality:          entry.quality,
		})
		log.Printf("output %s: starting capture %s", r.id, resolution)
		r.workers[resolution] = worker
		go worker.Run()
	}
	// Re-sync NDI senders when capture is already running but settings changed.
	for _, worker := range r.workers {
		worker.UpdateTeleport(settings.Teleport.Enabled && hub != nil && hub.Clients() > 0 && worker.cfg.resolution == settings.Teleport.Resolution, hub)
	}
}

func (r *outputRuntime) suspend() {
	r.mu.Lock()
	defer r.mu.Unlock()
	for resolution, worker := range r.workers {
		worker.Stop()
		delete(r.workers, resolution)
	}
}

func (r *outputRuntime) Close() {
	r.mu.Lock()
	r.closed = true
	workers := r.workers
	r.workers = map[string]*captureWorker{}
	hub := r.teleport
	r.teleport = nil
	r.mu.Unlock()
	for _, worker := range workers {
		worker.Stop()
	}
	if hub != nil {
		hub.Close()
	}
}

func (r *outputRuntime) Snapshot() []WorkerStatus {
	r.mu.Lock()
	defer r.mu.Unlock()
	result := make([]WorkerStatus, 0, len(r.workers))
	clients := 0
	if r.teleport != nil {
		clients = r.teleport.Clients()
	}
	for _, worker := range r.workers {
		status := worker.Status()
		status.TeleportClients = clients
		result = append(result, status)
	}
	return result
}

type desiredWorker struct {
	resolution       string
	ndi              bool
	ndiName          string
	ndiFormat        string
	ndiTransport     string
	ndiProtocol      string
	ndiMulticastAddr string
	teleport         bool
	teleportHub      *teleportHub
	teleportLabel    *string
	quality          int
	width            int
	height           int
}

func signature(worker desiredWorker) string {
	return strings.Join([]string{
		strconv.FormatBool(worker.ndi),
		worker.ndiName,
		worker.ndiFormat,
		worker.ndiTransport,
		worker.ndiProtocol,
		worker.ndiMulticastAddr,
		strconv.FormatBool(worker.teleport),
		strconv.Itoa(worker.quality),
	}, "|")
}

func valueOrEmpty(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}
