//go:build !ndi

package main

import "errors"

type ndiSender interface {
	SendJPEG([]byte) error
	Close() error
}

func ndiSupported() bool { return false }

func newNDISender(
	name string,
	format string,
	width int,
	height int,
	transport string,
	protocol string,
	multicastAddress string,
) (ndiSender, error) {
	return nil, errors.New("NDI support is not built into this streamer; rebuild with -tags ndi and the NDI SDK")
}
