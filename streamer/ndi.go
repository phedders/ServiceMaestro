//go:build ndi && cgo

package main

/*
#cgo CFLAGS: -I${SRCDIR}/ndi/include
#cgo LDFLAGS: -L${SRCDIR}/ndi/lib -L${SRCDIR}/ndi/lib/x86_64-linux-gnu -lndi
#include <stdlib.h>
#include <Processing.NDI.Lib.h>
*/
import "C"

import (
	"bytes"
	"errors"
	"fmt"
	"image/jpeg"
	"sync"
	"unsafe"
)

type ndiSender interface {
	SendJPEG([]byte) error
	Close() error
}

var ndiInit sync.Once
var ndiReady bool

func ndiSupported() bool {
	ndiInit.Do(func() {
		ndiReady = bool(C.NDIlib_initialize())
	})
	return ndiReady
}

type ndiSenderImpl struct {
	send       C.NDIlib_send_instance_t
	name       *C.char
	format     string
	width      int
	height     int
	buffer     unsafe.Pointer
	bufferSize int
	stride     int
}

func newNDISender(
	name string,
	format string,
	width int,
	height int,
	transport string,
	protocol string,
	multicastAddress string,
) (ndiSender, error) {
	if !ndiSupported() {
		return nil, errors.New("NDI runtime could not be initialised")
	}
	if width <= 0 || height <= 0 {
		return nil, errors.New("invalid NDI resolution")
	}
	if format != "bgra" && format != "uyvy" {
		format = "uyvy"
	}
	cname := C.CString(name)
	settings := C.NDIlib_send_create_t{
		p_ndi_name:  cname,
		clock_video: C.bool(true),
		clock_audio: C.bool(false),
	}
	send := C.NDIlib_send_create(&settings)
	if send == nil {
		C.free(unsafe.Pointer(cname))
		return nil, fmt.Errorf("could not create NDI sender %q", name)
	}
	// NDI negotiates unicast/multicast and UDP/TCP internally. The settings
	// are accepted for the UI and future SDK/runtime hints; the sender uses
	// the NDI runtime defaults for this host.
	_ = transport
	_ = protocol
	_ = multicastAddress
	stride := width * 2
	if format == "bgra" {
		stride = width * 4
	}
	return &ndiSenderImpl{
		send:   send,
		name:   cname,
		format: format,
		width:  width,
		height: height,
		stride: stride,
	}, nil
}

func (s *ndiSenderImpl) ensureBuffer(size int) error {
	if s.bufferSize >= size {
		return nil
	}
	if s.buffer != nil {
		C.free(s.buffer)
		s.buffer = nil
	}
	s.buffer = C.malloc(C.size_t(size))
	if s.buffer == nil {
		s.bufferSize = 0
		return errors.New("could not allocate NDI frame buffer")
	}
	s.bufferSize = size
	return nil
}

func (s *ndiSenderImpl) SendJPEG(data []byte) error {
	img, err := jpeg.Decode(bytes.NewReader(data))
	if err != nil {
		return fmt.Errorf("decode JPEG: %w", err)
	}
	size := s.width * s.height * 2
	if s.format == "bgra" {
		size = s.width * s.height * 4
	}
	if err := s.ensureBuffer(size); err != nil {
		return err
	}
	dst := unsafe.Slice((*byte)(s.buffer), size)
	bounds := img.Bounds()
	srcW := bounds.Dx()
	srcH := bounds.Dy()
	if srcW <= 0 || srcH <= 0 {
		return errors.New("empty frame")
	}
	if s.format == "bgra" {
		index := 0
		for y := 0; y < s.height; y++ {
			sy := bounds.Min.Y + y*srcH/s.height
			for x := 0; x < s.width; x++ {
				sx := bounds.Min.X + x*srcW/s.width
				r, g, b, a := img.At(sx, sy).RGBA()
				dst[index] = byte(b >> 8)
				dst[index+1] = byte(g >> 8)
				dst[index+2] = byte(r >> 8)
				dst[index+3] = byte(a >> 8)
				index += 4
			}
		}
	} else {
		index := 0
		for y := 0; y < s.height; y++ {
			sy := bounds.Min.Y + y*srcH/s.height
			for x := 0; x < s.width; x += 2 {
				r0, g0, b0, _ := img.At(bounds.Min.X+x*srcW/s.width, sy).RGBA()
				x1 := x + 1
				if x1 >= s.width {
					x1 = x
				}
				r1, g1, b1, _ := img.At(bounds.Min.X+x1*srcW/s.width, sy).RGBA()
				y0, u0, v0 := rgbToYuv(r0>>8, g0>>8, b0>>8)
				y1, u1, v1 := rgbToYuv(r1>>8, g1>>8, b1>>8)
				dst[index] = byte((u0 + u1) / 2)
				dst[index+1] = y0
				dst[index+2] = byte((v0 + v1) / 2)
				dst[index+3] = y1
				index += 4
			}
		}
	}

	frame := C.NDIlib_video_frame_v2_t{
		xres:                 C.int(s.width),
		yres:                 C.int(s.height),
		frame_rate_N:         C.int(30000),
		frame_rate_D:         C.int(1000),
		picture_aspect_ratio: C.float(float32(s.width) / float32(s.height)),
		frame_format_type:    C.NDIlib_frame_format_type_progressive,
		timecode:             C.NDIlib_send_timecode_synthesize,
		p_data:               (*C.uint8_t)(s.buffer),
		line_stride_in_bytes: C.int(s.stride),
	}
	if s.format == "bgra" {
		frame.FourCC = C.NDIlib_FourCC_video_type_BGRA
	} else {
		frame.FourCC = C.NDIlib_FourCC_video_type_UYVY
	}
	C.NDIlib_send_send_video_v2(s.send, &frame)
	return nil
}

func (s *ndiSenderImpl) Close() error {
	if s.send != nil {
		C.NDIlib_send_destroy(s.send)
		s.send = nil
	}
	if s.buffer != nil {
		C.free(s.buffer)
		s.buffer = nil
		s.bufferSize = 0
	}
	if s.name != nil {
		C.free(unsafe.Pointer(s.name))
		s.name = nil
	}
	return nil
}

func rgbToYuv(r uint32, g uint32, b uint32) (byte, byte, byte) {
	y := 0.299*float64(r) + 0.587*float64(g) + 0.114*float64(b)
	u := -0.169*float64(r) - 0.331*float64(g) + 0.5*float64(b) + 128
	v := 0.5*float64(r) - 0.419*float64(g) - 0.081*float64(b) + 128
	return clampByte(y), clampByte(u), clampByte(v)
}

func clampByte(value float64) byte {
	if value < 0 {
		return 0
	}
	if value > 255 {
		return 255
	}
	return byte(value)
}
