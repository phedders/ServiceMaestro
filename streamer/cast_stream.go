package main

import (
	"bufio"
	"encoding/binary"
	"errors"
	"io"
	"net/http"
	"sync"
)

// mp4Hub turns one fragmented-MP4 stream into an endless live HTTP response.
// Each cast receiver receives the init segment and then joins at the next
// keyframe, so it starts near live rather than replaying the current GOP.
type mp4Hub struct {
	token string

	mu         sync.Mutex
	init       []byte
	clients    map[chan []byte]struct{}
	joining    map[chan []byte]struct{}
	closed     bool
	videoTrack uint32
	trex       uint32
	ready      chan struct{}
	readyOnce  sync.Once
}

const mp4NonSync = 0x00010000

func newMP4Hub(token string) *mp4Hub {
	return &mp4Hub{
		token:   token,
		clients: map[chan []byte]struct{}{},
		joining: map[chan []byte]struct{}{},
		ready:   make(chan struct{}),
	}
}

func (h *mp4Hub) Token() string {
	return h.token
}

func (h *mp4Hub) Ready() <-chan struct{} {
	return h.ready
}

func (h *mp4Hub) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return
	}
	h.closed = true
	for ch := range h.clients {
		delete(h.clients, ch)
		close(ch)
	}
	for ch := range h.joining {
		delete(h.joining, ch)
		close(ch)
	}
}

func (h *mp4Hub) Pump(stream io.Reader) error {
	reader := bufio.NewReaderSize(stream, 64*1024)
	var fragment []byte
	for {
		kind, box, err := readMP4Box(reader)
		if err != nil {
			if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
				return nil
			}
			return err
		}
		switch kind {
		case "ftyp":
			h.mu.Lock()
			h.init = append(h.init[:0], box...)
			h.mu.Unlock()
		case "moov":
			track, trex := parseMP4Tracks(box)
			h.mu.Lock()
			h.init = append(h.init, box...)
			h.videoTrack = track
			h.trex = trex
			h.mu.Unlock()
		case "moof":
			fragment = append(fragment[:0], box...)
		case "mdat":
			if len(fragment) == 0 {
				continue
			}
			fragment = append(fragment, box...)
			h.mu.Lock()
			keyframe := h.videoTrack == 0 || startsWithKeyframe(fragment, h.videoTrack, h.trex)
			if keyframe {
				for ch := range h.joining {
					delete(h.joining, ch)
					h.clients[ch] = struct{}{}
				}
			}
			for ch := range h.clients {
				select {
				case ch <- fragment:
				default:
					// A receiver that cannot keep up should reconnect and join
					// at the next keyframe instead of growing an unbounded queue.
					delete(h.clients, ch)
					close(ch)
				}
			}
			hasInit := len(h.init) > 0
			h.mu.Unlock()
			fragment = nil
			if keyframe && hasInit {
				h.readyOnce.Do(func() { close(h.ready) })
			}
		}
	}
}

func (h *mp4Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	want := "/cast/stream/" + h.token + ".mp4"
	if r.URL.Path != want {
		http.NotFound(w, r)
		return
	}
	select {
	case <-h.ready:
	case <-r.Context().Done():
		return
	}

	mailbox := make(chan []byte, 64)
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		http.Error(w, "cast stream closed", http.StatusGone)
		return
	}
	init := append([]byte(nil), h.init...)
	h.joining[mailbox] = struct{}{}
	h.mu.Unlock()

	w.Header().Set("content-type", "video/mp4")
	w.Header().Set("cache-control", "no-cache, no-store")
	w.Header().Set("connection", "close")
	w.WriteHeader(http.StatusOK)
	flusher, _ := w.(http.Flusher)
	if r.Method == http.MethodHead {
		return
	}
	if len(init) > 0 {
		if _, err := w.Write(init); err != nil {
			h.remove(mailbox)
			return
		}
		if flusher != nil {
			flusher.Flush()
		}
	}
	for {
		select {
		case <-r.Context().Done():
			h.remove(mailbox)
			return
		case data, ok := <-mailbox:
			if !ok {
				return
			}
			if _, err := w.Write(data); err != nil {
				h.remove(mailbox)
				return
			}
			if flusher != nil {
				flusher.Flush()
			}
		}
	}
}

func (h *mp4Hub) remove(mailbox chan []byte) {
	h.mu.Lock()
	delete(h.clients, mailbox)
	delete(h.joining, mailbox)
	h.mu.Unlock()
}

// readMP4Box reads exactly one top-level ISO BMFF box.
func readMP4Box(r *bufio.Reader) (string, []byte, error) {
	var header [16]byte
	if _, err := io.ReadFull(r, header[:8]); err != nil {
		return "", nil, err
	}
	size := uint64(binary.BigEndian.Uint32(header[:4]))
	kind := string(header[4:8])
	headerLen := 8
	if size == 1 {
		if _, err := io.ReadFull(r, header[8:16]); err != nil {
			return "", nil, err
		}
		size = binary.BigEndian.Uint64(header[8:16])
		headerLen = 16
	} else if size == 0 {
		return "", nil, errors.New("unsupported MP4 box size 0")
	}
	if size < uint64(headerLen) {
		return "", nil, errors.New("invalid MP4 box size")
	}
	maxInt := uint64(^uint(0) >> 1)
	if size > maxInt {
		return "", nil, errors.New("MP4 box is too large")
	}
	box := make([]byte, int(size))
	copy(box, header[:headerLen])
	if _, err := io.ReadFull(r, box[headerLen:]); err != nil {
		return "", nil, err
	}
	return kind, box, nil
}

type mp4Child struct {
	kind    string
	payload []byte
}

func mp4Payload(box []byte) []byte {
	if len(box) < 8 {
		return nil
	}
	header := 8
	if binary.BigEndian.Uint32(box[:4]) == 1 {
		header = 16
	}
	if len(box) < header {
		return nil
	}
	return box[header:]
}

func parseMP4Children(data []byte) []mp4Child {
	children := make([]mp4Child, 0, 4)
	for len(data) >= 8 {
		size := int(binary.BigEndian.Uint32(data[:4]))
		if size == 1 {
			if len(data) < 16 {
				break
			}
			size = int(binary.BigEndian.Uint64(data[8:16]))
		}
		if size < 8 || size > len(data) {
			break
		}
		children = append(children, mp4Child{kind: string(data[4:8]), payload: data[8:size]})
		data = data[size:]
	}
	return children
}

func parseMP4Tracks(moov []byte) (uint32, uint32) {
	var videoTrack uint32
	trex := map[uint32]uint32{}
	for _, child := range parseMP4Children(mp4Payload(moov)) {
		switch child.kind {
		case "trak":
			var track uint32
			var handler string
			for _, part := range parseMP4Children(child.payload) {
				switch part.kind {
				case "tkhd":
					if len(part.payload) >= 16 {
						if part.payload[0] == 1 && len(part.payload) >= 24 {
							track = binary.BigEndian.Uint32(part.payload[20:24])
						} else {
							track = binary.BigEndian.Uint32(part.payload[12:16])
						}
					}
				case "mdia":
					for _, media := range parseMP4Children(part.payload) {
						if media.kind == "hdlr" && len(media.payload) >= 12 {
							handler = string(media.payload[8:12])
						}
					}
				}
			}
			if handler == "vide" {
				videoTrack = track
			}
		case "mvex":
			for _, part := range parseMP4Children(child.payload) {
				if part.kind != "trex" || len(part.payload) < 24 {
					continue
				}
				track := binary.BigEndian.Uint32(part.payload[4:8])
				trex[track] = binary.BigEndian.Uint32(part.payload[20:24])
			}
		}
	}
	return videoTrack, trex[videoTrack]
}

func startsWithKeyframe(moof []byte, videoTrack, trexDefault uint32) bool {
	for _, traf := range parseMP4Children(mp4Payload(moof)) {
		if traf.kind != "traf" {
			continue
		}
		var track uint32
		defaultFlags := trexDefault
		for _, part := range parseMP4Children(traf.payload) {
			switch part.kind {
			case "tfhd":
				if len(part.payload) < 8 {
					continue
				}
				flags := binary.BigEndian.Uint32(part.payload[:4]) & 0xffffff
				track = binary.BigEndian.Uint32(part.payload[4:8])
				if track != videoTrack {
					break
				}
				offset := 8
				for _, optional := range []struct {
					bit  uint32
					size int
				}{
					{0x01, 8},
					{0x02, 4},
					{0x08, 4},
					{0x10, 4},
				} {
					if flags&optional.bit != 0 {
						offset += optional.size
					}
				}
				if flags&0x20 != 0 && len(part.payload) >= offset+4 {
					defaultFlags = binary.BigEndian.Uint32(part.payload[offset : offset+4])
				}
			case "trun":
				if track != videoTrack || len(part.payload) < 8 {
					continue
				}
				flags := binary.BigEndian.Uint32(part.payload[:4]) & 0xffffff
				offset := 8
				if flags&0x01 != 0 {
					offset += 4
				}
				if flags&0x04 != 0 {
					if len(part.payload) < offset+4 {
						return false
					}
					first := binary.BigEndian.Uint32(part.payload[offset : offset+4])
					return first&mp4NonSync == 0
				}
				if flags&0x400 != 0 {
					if flags&0x100 != 0 {
						offset += 4
					}
					if flags&0x200 != 0 {
						offset += 4
					}
					if len(part.payload) < offset+4 {
						return false
					}
					first := binary.BigEndian.Uint32(part.payload[offset : offset+4])
					return first&mp4NonSync == 0
				}
				return defaultFlags&mp4NonSync == 0
			}
		}
	}
	return false
}
