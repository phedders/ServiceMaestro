package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"io"
	"log"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/page"
	"github.com/chromedp/chromedp"
)

type pulseSink struct {
	module int
	name   string
}

func randomToken(bytesCount int) string {
	buffer := make([]byte, bytesCount)
	if _, err := rand.Read(buffer); err != nil {
		return strconv.FormatInt(time.Now().UnixNano(), 16)
	}
	return hex.EncodeToString(buffer)
}

// newPulseSink creates a silent PulseAudio/PipeWire sink so one cast session
// can capture only its own Chromium audio, independent of other outputs.
func newPulseSink(ctx context.Context) (*pulseSink, error) {
	if _, err := exec.LookPath("pactl"); err != nil {
		return nil, fmt.Errorf("audio casting needs pactl (PulseAudio or PipeWire)")
	}
	name := "smcast-" + randomToken(4)
	command := exec.CommandContext(ctx, "pactl", "load-module", "module-null-sink",
		"sink_name="+name,
		"sink_properties=device.description=ServiceMaestroCast",
	)
	output, err := command.CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("could not create the cast audio sink: %s", strings.TrimSpace(string(output)))
	}
	module, err := strconv.Atoi(strings.TrimSpace(string(output)))
	if err != nil {
		_, _ = exec.CommandContext(ctx, "pactl", "unload-module", strings.TrimSpace(string(output))).CombinedOutput()
		return nil, fmt.Errorf("could not read the cast audio sink id: %s", strings.TrimSpace(string(output)))
	}
	return &pulseSink{module: module, name: name}, nil
}

func (s *pulseSink) Monitor() string {
	return s.name + ".monitor"
}

func (s *pulseSink) Close() {
	if s == nil || s.module == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	command := exec.CommandContext(ctx, "pactl", "unload-module", strconv.Itoa(s.module))
	if output, err := command.CombinedOutput(); err != nil {
		log.Printf("cast: could not remove audio sink %s: %s", s.name, strings.TrimSpace(string(output)))
	}
	s.module = 0
}

type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(data []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(data)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

type castEncoder struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	stderr *lockedBuffer
	done   chan error
}

func startCastEncoder(ctx context.Context, sink *pulseSink, width, height, fps int, hub *mp4Hub) (*castEncoder, error) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		return nil, fmt.Errorf("casting needs ffmpeg on the streamer host")
	}
	if fps <= 0 || fps > 60 {
		fps = 30
	}
	if width <= 0 || height <= 0 {
		width, height = 1920, 1080
	}
	keyframe := fps / 2
	if keyframe < 1 {
		keyframe = 1
	}
	audio := sink != nil
	args := []string{
		"-hide_banner", "-loglevel", "warning", "-nostdin",
		// image2pipe handles a non-seekable concatenated-JPEG stream; the
		// mjpeg demuxer expects a file and silently produces no frames on stdin.
		// Do not add a global -fflags nobuffer here: it makes image2pipe drop
		// every frame when an audio input is also present.
		"-f", "image2pipe", "-framerate", strconv.Itoa(fps), "-i", "pipe:0",
	}
	if audio {
		args = append(args,
			"-f", "pulse", "-fragment_size", "1920",
			"-i", sink.Monitor(),
		)
	}
	args = append(args, "-map", "0:v:0")
	if audio {
		args = append(args, "-map", "1:a:0")
	}
	args = append(args,
		"-c:v", "libx264",
		"-preset", "veryfast",
		"-tune", "zerolatency",
		"-profile:v", "main",
		"-pix_fmt", "yuv420p",
		"-g", strconv.Itoa(keyframe),
		"-keyint_min", strconv.Itoa(keyframe),
		"-sc_threshold", "0",
		"-b:v", "4M",
		"-maxrate", "6M",
		"-bufsize", "8M",
	)
	if audio {
		args = append(args,
			"-c:a", "aac",
			"-b:a", "192k",
			"-ac", "2",
			"-ar", "48000",
		)
	} else {
		args = append(args, "-an")
	}
	args = append(args,
		"-f", "mp4",
		"-movflags", "frag_keyframe+empty_moov+default_base_moof",
		"-frag_duration", "100000",
		"-flush_packets", "1",
		"pipe:1",
	)

	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	stderr := &lockedBuffer{}
	cmd.Stderr = stderr
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	encoder := &castEncoder{cmd: cmd, stdin: stdin, stderr: stderr, done: make(chan error, 1)}
	go func() {
		pumpErr := hub.Pump(stdout)
		waitErr := cmd.Wait()
		if pumpErr != nil && waitErr == nil {
			waitErr = pumpErr
		}
		encoder.done <- waitErr
		close(encoder.done)
	}()
	return encoder, nil
}

func (e *castEncoder) WriteFrame(frame []byte) error {
	if e == nil || len(frame) == 0 {
		return nil
	}
	_, err := e.stdin.Write(frame)
	return err
}

func (e *castEncoder) Close() {
	if e == nil {
		return
	}
	_ = e.stdin.Close()
	if e.cmd.Process != nil {
		_ = e.cmd.Process.Kill()
	}
}

func (e *castEncoder) Error() string {
	if e == nil || e.stderr == nil {
		return ""
	}
	return strings.TrimSpace(e.stderr.String())
}

type castCaptureConfig struct {
	outputID  string
	baseURL   string
	token     string
	width     int
	height    int
	fps       int
	audio     bool
	pulseSink string
	encoder   *castEncoder
	onFrame   func()
	chromium  string
}

// captureCastFrames drives a dedicated headless Chromium instance and pipes
// JPEG screencast frames into the live fMP4 encoder.
func captureCastFrames(ctx context.Context, cfg castCaptureConfig) error {
	opts := append([]chromedp.ExecAllocatorOption{}, chromedp.DefaultExecAllocatorOptions[:]...)
	opts = append(opts,
		chromedp.ExecPath(cfg.chromium),
		chromedp.Flag("headless", true),
		chromedp.Flag("no-sandbox", true),
		chromedp.Flag("disable-dev-shm-usage", true),
		chromedp.Flag("hide-scrollbars", true),
		chromedp.Flag("autoplay-policy", "no-user-gesture-required"),
		chromedp.WindowSize(cfg.width, cfg.height),
	)
	if cfg.audio {
		// chromedp's Headless option adds --mute-audio; override it so the
		// capture browser can play the output's video audio into the sink.
		opts = append(opts,
			chromedp.Env("PULSE_SINK="+cfg.pulseSink),
			chromedp.Flag("mute-audio", false),
		)
	} else {
		opts = append(opts, chromedp.Flag("mute-audio", true))
	}
	allocCtx, allocCancel := chromedp.NewExecAllocator(ctx, opts...)
	defer allocCancel()
	browserCtx, browserCancel := chromedp.NewContext(allocCtx)
	defer browserCancel()

	url := fmt.Sprintf("%s/display/%s?token=%s&cast=1",
		strings.TrimRight(cfg.baseURL, "/"),
		cfg.outputID,
		cfg.token,
	)
	if _, err := chromedp.Run(browserCtx, chromedp.EmulateViewport(int64(cfg.width), int64(cfg.height))); err != nil {
		return err
	}
	if _, err := chromedp.Run(browserCtx, chromedp.Navigate(url)); err != nil {
		return err
	}

	quality := int64(80)
	var frameMu sync.Mutex
	var latest []byte
	if _, err := chromedp.Run(browserCtx, func(ctx context.Context, target *chromedp.Target) (chromedp.Void, error) {
		go func() {
			for event, err := range cdp.Events(ctx, target, page.ScreencastFrame) {
				if err != nil {
					return
				}
				if len(event.Data) == 0 {
					continue
				}
				frameMu.Lock()
				latest = append(latest[:0], event.Data...)
				frameMu.Unlock()
				go func(sessionID int64) {
					_, _ = cdp.Call(ctx, target, page.ScreencastFrameAck, page.ScreencastFrameAckParams{SessionID: sessionID})
				}(event.SessionID)
			}
		}()
		_, err := cdp.Call(ctx, target, page.StartScreencast, page.StartScreencastParams{
			Format:        page.StartScreencastFormatJpeg,
			Quality:       &quality,
			MaxWidth:      int64(cfg.width),
			MaxHeight:     int64(cfg.height),
			EveryNthFrame: 1,
		})
		return chromedp.Void{}, err
	}); err != nil {
		return err
	}

	ticker := time.NewTicker(time.Second / time.Duration(cfg.fps))
	defer ticker.Stop()
	for {
		select {
		case <-browserCtx.Done():
			return browserCtx.Err()
		case <-ticker.C:
			frameMu.Lock()
			frame := append([]byte(nil), latest...)
			frameMu.Unlock()
			if len(frame) == 0 {
				continue
			}
			if err := cfg.encoder.WriteFrame(frame); err != nil {
				return err
			}
			if cfg.onFrame != nil {
				cfg.onFrame()
			}
		}
	}
}
