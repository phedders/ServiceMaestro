package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

var version = "dev"

type NDISettings struct {
	Enabled          bool     `json:"enabled"`
	SourceName       *string  `json:"sourceName"`
	Resolutions      []string `json:"resolutions"`
	Format           string   `json:"format"`
	Transport        string   `json:"transport"`
	Protocol         string   `json:"protocol"`
	MulticastAddress *string  `json:"multicastAddress"`
}

type TeleportSettings struct {
	Enabled    bool    `json:"enabled"`
	SourceName *string `json:"sourceName"`
	Port       int     `json:"port"`
	Quality    int     `json:"quality"`
	Resolution string  `json:"resolution"`
}

type StreamSettings struct {
	NDI      NDISettings      `json:"ndi"`
	Teleport TeleportSettings `json:"teleport"`
}

type OutputStream struct {
	ID     string         `json:"id"`
	Label  string         `json:"label"`
	Stream StreamSettings `json:"stream"`
}

type Config struct {
	DisplayBaseURL string         `json:"displayBaseUrl"`
	DisplayToken   string         `json:"displayToken"`
	Outputs        []OutputStream `json:"outputs"`
}

type WorkerStatus struct {
	ID              string `json:"id"`
	Output          string `json:"output"`
	Resolution      string `json:"resolution"`
	State           string `json:"state"`
	Error           string `json:"error,omitempty"`
	NDI             bool   `json:"ndi"`
	Teleport        bool   `json:"teleport"`
	TeleportClients int    `json:"teleportClients"`
	Frames          uint64 `json:"frames"`
}

type StatusResponse struct {
	Version string         `json:"version"`
	NDI     bool           `json:"ndi"`
	Workers []WorkerStatus `json:"workers"`
	Casts   []castStatus   `json:"casts"`
}

type server struct {
	token    string
	manager  *Manager
	mu       sync.Mutex
	lastSeen time.Time
}

func main() {
	addr := envOr("SM_STREAMER_ADDR", "127.0.0.1:47990")
	token := os.Getenv("SM_STREAMER_TOKEN")
	chromium := envOr("SM_CHROMIUM", "chromium")
	tokenDisplay := os.Getenv("SM_STREAMER_VERBOSE") == "1"

	manager := NewManager(chromium)
	srv := &server{token: token, manager: manager}

	mux := http.NewServeMux()
	mux.HandleFunc("/v1/config", srv.auth(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPut {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var cfg Config
		if err := json.NewDecoder(r.Body).Decode(&cfg); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		srv.mu.Lock()
		srv.lastSeen = time.Now()
		srv.mu.Unlock()
		log.Printf("config received: %d output(s)", len(cfg.Outputs))
		manager.Apply(cfg)
		writeJSON(w, map[string]any{"ok": true})
	}))
	mux.HandleFunc("/v1/status", srv.auth(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, manager.Status())
	}))
	mux.HandleFunc("/v1/suspend", srv.auth(func(w http.ResponseWriter, r *http.Request) {
		manager.Suspend()
		writeJSON(w, map[string]any{"ok": true})
	}))
	mux.HandleFunc("/v1/cast/devices", srv.auth(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		devices, err := discoverCastDevices(r.Context(), 4*time.Second)
		if err != nil {
			writeJSON(w, map[string]any{"devices": []castDevice{}, "error": err.Error()})
			return
		}
		writeJSON(w, map[string]any{"devices": devices})
	}))
	mux.HandleFunc("/v1/cast/start", srv.auth(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var request castStartRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		status, err := manager.StartCast(request)
		if err != nil {
			writeJSON(w, map[string]any{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, map[string]any{"ok": true, "cast": status})
	}))
	mux.HandleFunc("/v1/cast/stop", srv.auth(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var request castStopRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, map[string]any{"ok": manager.StopCast(request)})
	}))
	mux.HandleFunc("/cast/stream/", func(w http.ResponseWriter, r *http.Request) {
		manager.ServeCastStream(w, r)
	})
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"ok": true, "version": version})
	})

	log.Printf("Service Maestro Streamer %s listening on %s", version, addr)
	if tokenDisplay {
		log.Printf("streamer token authentication enabled")
	}
	httpServer := &http.Server{
		Addr:              addr,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	if err := httpServer.ListenAndServe(); err != nil {
		log.Fatal(err)
	}
}

func (s *server) auth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.token != "" && r.Header.Get("x-streamer-token") != s.token {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		next(w, r)
	}
}

func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}

func envOr(name, fallback string) string {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return fallback
	}
	return value
}
