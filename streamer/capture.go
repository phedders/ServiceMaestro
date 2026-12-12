package main

import (
	"context"
	"fmt"
	"log"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/page"
	"github.com/chromedp/chromedp"
)

type captureConfig struct {
	outputID         string
	label            string
	baseURL          string
	token            string
	resolution       string
	width            int
	height           int
	chromium         string
	ndi              bool
	ndiName          string
	ndiFormat        string
	ndiTransport     string
	ndiProtocol      string
	ndiMulticastAddr string
	teleport         bool
	hub              *teleportHub
	quality          int
}

type captureWorker struct {
	cfg captureConfig
	sig string

	ctx    context.Context
	cancel context.CancelFunc
	done   chan struct{}

	mu       sync.RWMutex
	frame    []byte
	ndi      ndiSender
	hub      *teleportHub
	teleport bool
	state    string
	err      string
	frames   uint64
}

func newCaptureWorker(cfg captureConfig) *captureWorker {
	if cfg.quality <= 0 {
		cfg.quality = 70
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &captureWorker{
		cfg:    cfg,
		ctx:    ctx,
		cancel: cancel,
		sig: signature(desiredWorker{
			ndi:              cfg.ndi,
			ndiName:          cfg.ndiName,
			ndiFormat:        cfg.ndiFormat,
			ndiTransport:     cfg.ndiTransport,
			ndiProtocol:      cfg.ndiProtocol,
			ndiMulticastAddr: cfg.ndiMulticastAddr,
			teleport:         cfg.teleport,
			quality:          cfg.quality,
		}),
		hub:      cfg.hub,
		teleport: cfg.teleport,
		state:    "starting",
		done:     make(chan struct{}),
	}
}

func (w *captureWorker) Signature() string {
	return w.sig
}

func (w *captureWorker) UpdateTeleport(enabled bool, hub *teleportHub) {
	w.mu.Lock()
	w.teleport = enabled
	w.hub = hub
	w.mu.Unlock()
}

func (w *captureWorker) Run() {
	defer close(w.done)
	defer w.cancel()

	if w.cfg.ndi {
		sender, err := newNDISender(
			w.cfg.ndiName,
			w.cfg.ndiFormat,
			w.cfg.width,
			w.cfg.height,
			w.cfg.ndiTransport,
			w.cfg.ndiProtocol,
			w.cfg.ndiMulticastAddr,
		)
		if err != nil {
			w.setError(err)
			if !w.teleportEnabled() {
				return
			}
		} else {
			w.mu.Lock()
			w.ndi = sender
			w.mu.Unlock()
			defer sender.Close()
		}
	}

	for {
		if w.ctx.Err() != nil {
			w.setState("stopped", "")
			return
		}
		w.setState("starting", "")
		err := w.captureOnce()
		if w.ctx.Err() != nil {
			w.setState("stopped", "")
			return
		}
		w.setError(err)
		select {
		case <-w.ctx.Done():
			w.setState("stopped", "")
			return
		case <-time.After(2 * time.Second):
		}
	}
}

func (w *captureWorker) captureOnce() error {
	opts := append([]chromedp.ExecAllocatorOption{},
		chromedp.DefaultExecAllocatorOptions[:]...,
	)
	opts = append(opts,
		chromedp.ExecPath(w.cfg.chromium),
		chromedp.Flag("headless", true),
		chromedp.Flag("no-sandbox", true),
		chromedp.Flag("disable-dev-shm-usage", true),
		chromedp.Flag("hide-scrollbars", true),
		chromedp.Flag("mute-audio", true),
		chromedp.WindowSize(w.cfg.width, w.cfg.height),
	)

	allocCtx, allocCancel := chromedp.NewExecAllocator(w.ctx, opts...)
	defer allocCancel()
	browserCtx, browserCancel := chromedp.NewContext(allocCtx)
	defer browserCancel()

	url := fmt.Sprintf(
		"%s/display/%s?token=%s",
		w.cfg.baseURL,
		strings.TrimSpace(w.cfg.outputID),
		w.cfg.token,
	)
	if _, err := chromedp.Run(browserCtx, chromedp.EmulateViewport(int64(w.cfg.width), int64(w.cfg.height))); err != nil {
		return err
	}
	if _, err := chromedp.Run(browserCtx, chromedp.Navigate(url)); err != nil {
		return err
	}
	quality := int64(w.cfg.quality)
	if _, err := chromedp.Run(browserCtx, func(ctx context.Context, target *chromedp.Target) (chromedp.Void, error) {
		go func() {
			for event, err := range cdp.Events(ctx, target, page.ScreencastFrame) {
				if err != nil {
					return
				}
				if len(event.Data) == 0 {
					continue
				}
				w.mu.Lock()
				w.frame = event.Data
				w.frames++
				w.mu.Unlock()
				go func(sessionID int64) {
					_, _ = cdp.Call(ctx, target, page.ScreencastFrameAck, page.ScreencastFrameAckParams{SessionID: sessionID})
				}(event.SessionID)
			}
		}()
		_, err := cdp.Call(ctx, target, page.StartScreencast, page.StartScreencastParams{
			Format:        page.StartScreencastFormatJpeg,
			Quality:       &quality,
			MaxWidth:      int64(w.cfg.width),
			MaxHeight:     int64(w.cfg.height),
			EveryNthFrame: 1,
		})
		return chromedp.Void{}, err
	}); err != nil {
		return err
	}

	w.setState("running", "")
	ticker := time.NewTicker(time.Second / 30)
	defer ticker.Stop()
	for {
		select {
		case <-w.ctx.Done():
			return nil
		case <-ticker.C:
			w.mu.RLock()
			frame := w.frame
			w.mu.RUnlock()
			if len(frame) == 0 {
				continue
			}
			w.send(frame)
		}
	}
}

func (w *captureWorker) send(frame []byte) {
	w.mu.RLock()
	ndi := w.ndi
	hub := w.hub
	teleport := w.teleport
	w.mu.RUnlock()
	if teleport && hub != nil {
		hub.Send(frame)
	}
	if ndi != nil {
		if err := ndi.SendJPEG(frame); err != nil {
			log.Printf("streamer %s/%s: NDI send failed: %v", w.cfg.outputID, w.cfg.resolution, err)
		}
	}
}

func (w *captureWorker) Stop() {
	if w.cancel != nil {
		w.cancel()
	}
	select {
	case <-w.done:
	case <-time.After(5 * time.Second):
	}
	w.setState("stopped", "")
}

func (w *captureWorker) teleportEnabled() bool {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.teleport
}

func (w *captureWorker) setState(state, err string) {
	w.mu.Lock()
	w.state = state
	w.err = err
	w.mu.Unlock()
}

func (w *captureWorker) setError(err error) {
	if err == nil {
		return
	}
	w.setState("error", err.Error())
	log.Printf("streamer %s/%s: %v", w.cfg.outputID, w.cfg.resolution, err)
}

func (w *captureWorker) Status() WorkerStatus {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return WorkerStatus{
		ID:         w.cfg.outputID + "/" + w.cfg.resolution,
		Output:     w.cfg.outputID,
		Resolution: w.cfg.resolution,
		State:      w.state,
		Error:      w.err,
		NDI:        w.ndi != nil,
		Teleport:   w.teleport,
		Frames:     atomic.LoadUint64(&w.frames),
	}
}

func parseResolution(value string) (int, int, bool) {
	parts := strings.Split(strings.ToLower(strings.TrimSpace(value)), "x")
	if len(parts) != 2 {
		return 0, 0, false
	}
	width, err := strconv.Atoi(parts[0])
	if err != nil {
		return 0, 0, false
	}
	height, err := strconv.Atoi(parts[1])
	if err != nil {
		return 0, 0, false
	}
	if width < 160 || height < 90 || width > 7680 || height > 4320 {
		return 0, 0, false
	}
	return width, height, true
}
