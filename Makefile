SHELL := /bin/bash

# Container image published by `make publish`.
IMAGE ?= ghcr.io/phedders/servicemaestro
# OCI artifact image containing the installable packages.
PACKAGES_IMAGE ?= ghcr.io/phedders/servicemaestro-packages
VERSION ?= $(shell node -p "require('./package.json').version")
DEB_VERSION ?= $(subst -,~,$(VERSION))
TAG ?= $(VERSION)
DOCKER ?= docker
BUN ?= $(if $(wildcard $(HOME)/.bun/bin/bun),$(HOME)/.bun/bin/bun,bun)
GHCR_USER ?= $(if $(GITHUB_ACTOR),$(GITHUB_ACTOR),phedders)
PUBLISH_LATEST ?= 1
PACKAGE_BUNDLE_DIR ?= dist/package-bundle

IMAGE_TAGS = --tag "$(IMAGE):$(TAG)"$(if $(and $(filter 1,$(PUBLISH_LATEST)),$(filter-out latest,$(TAG))), --tag "$(IMAGE):latest")
PACKAGES_IMAGE_TAGS = --tag "$(PACKAGES_IMAGE):$(TAG)"$(if $(and $(filter 1,$(PUBLISH_LATEST)),$(filter-out latest,$(TAG))), --tag "$(PACKAGES_IMAGE):latest")
STREAMER_IMAGE_TAGS = --tag "$(IMAGE):$(TAG)-streamer"$(if $(and $(filter 1,$(PUBLISH_LATEST)),$(filter-out latest,$(TAG))), --tag "$(IMAGE):latest-streamer")
YTDLP_IMAGE_TAGS = --tag "$(IMAGE):$(TAG)-ytdlp"$(if $(and $(filter 1,$(PUBLISH_LATEST)),$(filter-out latest,$(TAG))), --tag "$(IMAGE):latest-ytdlp")
BUN_IMAGE_TAGS = --tag "$(IMAGE):$(TAG)-bun"$(if $(and $(filter 1,$(PUBLISH_LATEST)),$(filter-out latest latest-bun,$(TAG))), --tag "$(IMAGE):latest-bun")

.PHONY: help image image-bun bun-linux av-ws-bridge av-ws-bridge-packages streamer streamer-ndi streamer-image ytdlp-image deb desktop desktop-linux desktop-windows desktop-macos server-packages server-deb server-rpm packages all-packages appimages package-bundle package-bundle-contents package-bundle-image login publish publish-bun publish-all clean-gh-actions

help:
	@printf '%s\n' \
		'Service Maestro targets:' \
		'  make image            Build $(IMAGE):$(TAG)' \
		'  make image-bun        Build the Alpine/musl Bun image (:<tag>-bun and :latest-bun)' \
		'  make bun-linux        Build glibc and musl Linux Bun binaries in dist/bun' \
		'  make av-ws-bridge      Build the AV-WS-Bridge WebSocket/MIDI bridge for all platforms' \
		'  make av-ws-bridge-packages  Build AV-WS-Bridge binaries, .deb, .rpm and .zip packages' \
		'  make streamer         Build the optional Service Maestro Streamer companion' \
		'  make streamer-ndi     Build the streamer with NDI support (requires the NDI SDK)' \
		'  make streamer-image   Build the optional streamer container image' \
		'  make ytdlp-image      Build the optional yt-dlp YouTube import service image' \
		'  make deb              Build the CLI Debian package' \
		'  make server-packages  Build server .deb, .rpm and .src.rpm' \
		'  make server-deb       Build the server Debian package' \
		'  make server-rpm       Build the server RPM and SRPM' \
		'  make packages         Build CLI and server packages' \
		'  make desktop          Build Windows and macOS desktop ZIPs' \
		'  make desktop-linux    Build the Linux desktop tarball used by AppImages' \
		'  make appimages        Build AppImages for every component' \
		'  make desktop-windows  Build the Windows desktop ZIP' \
		'  make desktop-macos    Build both macOS desktop ZIPs' \
		'  make all-packages     Build all CLI, server and desktop packages' \
		'  make package-bundle   Collect packages and SHA256SUMS in $(PACKAGE_BUNDLE_DIR)' \
		'  make login            Log in to GHCR using GHCR_TOKEN or GITHUB_TOKEN' \
		'  make publish          Build and push the app image (including the Bun image)' \
		'  make publish-bun      Build and push the Bun image to GHCR' \
		'  make publish-all      Build everything, push the app, Bun, streamer, yt-dlp and package-bundle images to GHCR' \
		'  make clean-gh-actions Delete older GitHub Actions runs (keeps the newest 4)' \
		'' \
		'Variables:' \
		'  IMAGE=$(IMAGE)' \
		'  PACKAGES_IMAGE=$(PACKAGES_IMAGE)' \
		'  TAG=$(TAG)' \
		'  VERSION=$(VERSION)' \
		'  DEB_VERSION=$(DEB_VERSION)' \
		'  PUBLISH_LATEST=$(PUBLISH_LATEST)' \
		'  DOCKER=$(DOCKER)' \
		'  BUN=$(BUN)' \
		'  GHCR_USER=$(GHCR_USER)'


image:
	@test -n "$(TAG)" || { echo "TAG is empty; set TAG=... or add a version to package.json"; exit 1; }
	$(DOCKER) build \
		--label "org.opencontainers.image.source=https://github.com/phedders/ServiceMaestro" \
		--label "org.opencontainers.image.title=Service Maestro" \
		--label "org.opencontainers.image.version=$(TAG)" \
		--build-arg "SM_BUILD_COMMIT=$(shell git rev-parse HEAD 2>/dev/null)" \
		--build-arg "SM_BUILD_REF=$(shell git describe --tags --always --dirty 2>/dev/null)" \
		--build-arg "SM_BUILD_BRANCH=$(shell git rev-parse --abbrev-ref HEAD 2>/dev/null)" \
		--build-arg "SM_BUILD_TIME=$(shell date -u +%Y-%m-%dT%H:%M:%SZ)" \
		$(IMAGE_TAGS) \
		.

image-bun:
	@test -n "$(TAG)" || { echo "TAG is empty; set TAG=... or add a version to package.json"; exit 1; }
	$(DOCKER) build \
		--label "org.opencontainers.image.source=https://github.com/phedders/ServiceMaestro" \
		--label "org.opencontainers.image.title=Service Maestro (Bun/Alpine)" \
		--label "org.opencontainers.image.version=$(TAG)" \
		--build-arg "SM_BUILD_COMMIT=$(shell git rev-parse HEAD 2>/dev/null)" \
		--build-arg "SM_BUILD_REF=$(shell git describe --tags --always --dirty 2>/dev/null)" \
		--build-arg "SM_BUILD_BRANCH=$(shell git rev-parse --abbrev-ref HEAD 2>/dev/null)" \
		--build-arg "SM_BUILD_TIME=$(shell date -u +%Y-%m-%dT%H:%M:%SZ)" \
		$(BUN_IMAGE_TAGS) \
		-f Dockerfile.bun \
		.

bun-linux:
	npm run build
	mkdir -p dist/bun
	$(BUN) build --compile --target=bun-linux-x64 \
		--outfile dist/bun/service-maestro-linux-x64 \
		packages/server/dist/index.js
	$(BUN) build --compile --target=bun-linux-x64-musl \
		--outfile dist/bun/service-maestro-linux-x64-musl \
		packages/server/dist/index.js
	file dist/bun/service-maestro-linux-x64 dist/bun/service-maestro-linux-x64-musl

av-ws-bridge:
	mkdir -p dist/av-ws-bridge
	cd clients/av-ws-bridge && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o ../../dist/av-ws-bridge/av-ws-bridge-linux-amd64 .
	cd clients/av-ws-bridge && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o ../../dist/av-ws-bridge/av-ws-bridge-linux-arm64 .
	cd clients/av-ws-bridge && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o ../../dist/av-ws-bridge/av-ws-bridge-windows-amd64.exe .
	cd clients/av-ws-bridge && CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o ../../dist/av-ws-bridge/av-ws-bridge-darwin-arm64 .
	cd clients/av-ws-bridge && CGO_ENABLED=0 GOOS=darwin GOARCH=amd64 go build -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o ../../dist/av-ws-bridge/av-ws-bridge-darwin-amd64 .
	cp packaging/av-ws-bridge/*.desktop dist/av-ws-bridge/
	cp packaging/av-ws-bridge/*.svg dist/av-ws-bridge/
	cp packaging/av-ws-bridge/*.json dist/av-ws-bridge/
	file dist/av-ws-bridge/*

av-ws-bridge-packages:
	VERSION="$(VERSION)" python3 packaging/av-ws-bridge/build.py

streamer:
	mkdir -p dist/streamer
	cd streamer && go build -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o ../dist/streamer/service-maestro-streamer .
	file dist/streamer/service-maestro-streamer

streamer-ndi:
	mkdir -p dist/streamer
	cd streamer && go build -tags ndi -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o ../dist/streamer/service-maestro-streamer-ndi .
	file dist/streamer/service-maestro-streamer-ndi

streamer-image:
	@test -n "$(TAG)" || { echo "TAG is empty; set TAG=... or add a version to package.json"; exit 1; }
	$(DOCKER) build \
		--label "org.opencontainers.image.source=https://github.com/phedders/ServiceMaestro" \
		--label "org.opencontainers.image.title=Service Maestro Streamer" \
		--label "org.opencontainers.image.version=$(TAG)" \
		--build-arg "SM_VERSION=$(TAG)" \
		-f Dockerfile.streamer \
		$(STREAMER_IMAGE_TAGS) \
		.

ytdlp-image:
	@test -n "$(TAG)" || { echo "TAG is empty; set TAG=... or add a version to package.json"; exit 1; }
	$(DOCKER) build \
		--label "org.opencontainers.image.source=https://github.com/phedders/ServiceMaestro" \
		--label "org.opencontainers.image.title=Service Maestro yt-dlp Import Service" \
		--label "org.opencontainers.image.version=$(TAG)" \
		-f Dockerfile.ytdlp \
		$(YTDLP_IMAGE_TAGS) \
		.

deb:
	VERSION="$(VERSION)" "$(CURDIR)/tools/build-deb"

server-packages:
	VERSION="$(VERSION)" python3 packaging/server/build.py

server-deb:
	VERSION="$(VERSION)" python3 packaging/server/build.py --format deb

server-rpm:
	VERSION="$(VERSION)" python3 packaging/server/build.py --format rpm

packages: deb server-packages

desktop:
	VERSION="$(VERSION)" python3 packaging/desktop/build.py

desktop-linux:
	VERSION="$(VERSION)" python3 packaging/desktop/build.py --target linux-x64

appimages: desktop-linux packages av-ws-bridge-packages streamer
	VERSION="$(VERSION)" python3 packaging/appimage/build.py --version "$(VERSION)"
	file dist/appimage/*.AppImage

desktop-windows:
	VERSION="$(VERSION)" python3 packaging/desktop/build.py --target windows-x64

desktop-macos:
	VERSION="$(VERSION)" python3 packaging/desktop/build.py --target macos-arm64 --target macos-x64

all-packages: packages desktop av-ws-bridge-packages streamer appimages

package-bundle: all-packages package-bundle-contents

package-bundle-contents:
	rm -rf "$(PACKAGE_BUNDLE_DIR)"
	mkdir -p "$(PACKAGE_BUNDLE_DIR)"
	cp dist/service-maestro-cli_$(DEB_VERSION)_all.deb "$(PACKAGE_BUNDLE_DIR)/"
	cp dist/server/service-maestro-server_$(DEB_VERSION)_amd64.deb "$(PACKAGE_BUNDLE_DIR)/"
	cp dist/server/service-maestro-server-$(VERSION)-1.x86_64.rpm "$(PACKAGE_BUNDLE_DIR)/"
	cp dist/server/service-maestro-server-$(VERSION)-1.src.rpm "$(PACKAGE_BUNDLE_DIR)/"
	cp dist/desktop/ServiceMaestro-*.zip "$(PACKAGE_BUNDLE_DIR)/"
	cp dist/av-ws-bridge/av-ws-bridge_$(DEB_VERSION)_amd64.deb "$(PACKAGE_BUNDLE_DIR)/"
	cp dist/av-ws-bridge/av-ws-bridge_$(DEB_VERSION)_arm64.deb "$(PACKAGE_BUNDLE_DIR)/"
	cp dist/av-ws-bridge/av-ws-bridge-$(VERSION)-1.x86_64.rpm "$(PACKAGE_BUNDLE_DIR)/"
	cp dist/av-ws-bridge/AV-WS-Bridge-$(VERSION)-*.zip "$(PACKAGE_BUNDLE_DIR)/"
	cp dist/appimage/*-$(VERSION)-x86_64.AppImage "$(PACKAGE_BUNDLE_DIR)/"
	cp dist/streamer/service-maestro-streamer "$(PACKAGE_BUNDLE_DIR)/"
	cp packaging/packages/README.md "$(PACKAGE_BUNDLE_DIR)/README.md"
	cd "$(PACKAGE_BUNDLE_DIR)" && find . -maxdepth 1 -type f ! -name SHA256SUMS -printf '%f\n' | sort | xargs sha256sum > SHA256SUMS
	@echo "Package bundle: $(PACKAGE_BUNDLE_DIR)"

package-bundle-image: package-bundle
	$(DOCKER) build \
		--label "org.opencontainers.image.source=https://github.com/phedders/ServiceMaestro" \
		--label "org.opencontainers.image.title=Service Maestro packages" \
		--label "org.opencontainers.image.version=$(TAG)" \
		-f packaging/packages/Dockerfile \
		$(PACKAGES_IMAGE_TAGS) \
		"$(PACKAGE_BUNDLE_DIR)"

up: image
	git push
	docker compose up -d

login:
	@TOKEN="$${GHCR_TOKEN:-$${GITHUB_TOKEN:-}}"; \
	if [ -z "$$TOKEN" ]; then \
		echo 'Set GHCR_TOKEN or GITHUB_TOKEN to a GitHub token that can write packages.'; \
		echo 'Example: read -rsp "GHCR token: " GHCR_TOKEN; echo'; \
		exit 1; \
	fi; \
	printf '%s' "$$TOKEN" | $(DOCKER) login ghcr.io --username "$(GHCR_USER)" --password-stdin

publish: image image-bun
	git push
	@TOKEN="$${GHCR_TOKEN:-$${GITHUB_TOKEN:-}}"; \
	if [ -n "$$TOKEN" ]; then \
		printf '%s' "$$TOKEN" | $(DOCKER) login ghcr.io --username "$(GHCR_USER)" --password-stdin; \
	fi
	$(DOCKER) push "$(IMAGE):$(TAG)"
	$(DOCKER) push "$(IMAGE):$(TAG)-bun"
	@if [ "$(PUBLISH_LATEST)" = "1" ] && [ "$(TAG)" != "latest" ]; then \
		$(DOCKER) push "$(IMAGE):latest"; \
	fi
	@if [ "$(PUBLISH_LATEST)" = "1" ] && [ "$(TAG)" != "latest" ] && [ "$(TAG)" != "latest-bun" ]; then \
		$(DOCKER) push "$(IMAGE):latest-bun"; \
	fi
	@echo "Published $(IMAGE):$(TAG) and $(IMAGE):$(TAG)-bun"

publish-bun: image-bun
	@TOKEN="$${GHCR_TOKEN:-$${GITHUB_TOKEN:-}}"; \
	if [ -n "$$TOKEN" ]; then \
		printf '%s' "$$TOKEN" | $(DOCKER) login ghcr.io --username "$(GHCR_USER)" --password-stdin; \
	fi
	$(DOCKER) push "$(IMAGE):$(TAG)-bun"
	@if [ "$(PUBLISH_LATEST)" = "1" ] && [ "$(TAG)" != "latest" ] && [ "$(TAG)" != "latest-bun" ]; then \
		$(DOCKER) push "$(IMAGE):latest-bun"; \
	fi
	@echo "Published $(IMAGE):$(TAG)-bun"

publish-all: image image-bun streamer-image ytdlp-image package-bundle package-bundle-image
	git push
	@TOKEN="$${GHCR_TOKEN:-$${GITHUB_TOKEN:-}}"; \
	if [ -n "$$TOKEN" ]; then \
		printf '%s' "$$TOKEN" | $(DOCKER) login ghcr.io --username "$(GHCR_USER)" --password-stdin; \
	fi
	$(DOCKER) push "$(IMAGE):$(TAG)"
	$(DOCKER) push "$(IMAGE):$(TAG)-bun"
	$(DOCKER) push "$(IMAGE):$(TAG)-streamer"
	$(DOCKER) push "$(IMAGE):$(TAG)-ytdlp"
	$(DOCKER) push "$(PACKAGES_IMAGE):$(TAG)"
	@if [ "$(PUBLISH_LATEST)" = "1" ] && [ "$(TAG)" != "latest" ]; then \
		$(DOCKER) push "$(IMAGE):latest"; \
		$(DOCKER) push "$(IMAGE):latest-bun"; \
		$(DOCKER) push "$(IMAGE):latest-streamer"; \
		$(DOCKER) push "$(IMAGE):latest-ytdlp"; \
		$(DOCKER) push "$(PACKAGES_IMAGE):latest"; \
	fi
	@echo "Published $(IMAGE):$(TAG), $(IMAGE):$(TAG)-bun, $(IMAGE):$(TAG)-streamer, $(IMAGE):$(TAG)-ytdlp and $(PACKAGES_IMAGE):$(TAG)"

# Delete older GitHub Actions runs, keeping the newest four.
clean-gh-actions:
	@command -v gh >/dev/null 2>&1 || { echo 'gh CLI is required for clean-gh-actions'; exit 1; }
	gh run list --limit 1000 --json databaseId --jq '.[].databaseId' | tail -n +10 | tac | xargs -r -II gh run delete I
