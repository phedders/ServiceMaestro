# Master build prompts

Use these prompts in order when rebuilding Service Maestro from an empty repository. Each prompt is
cumulative: finish it, run typecheck/build/tests, then continue. The existing docs are the detailed
acceptance specifications. Do not remove or regress capabilities from earlier prompts.

## Global rules for every prompt

- Stack: Node.js 24+, npm workspaces, TypeScript, React 18 + Vite, Fastify 5, SQLite via
  `better-sqlite3`, Socket.IO, Zod, sanitised HTML/Markdown, Git-backed shared data.
- Keep `packages/shared` as the single source of truth for API types, Zod schemas and adapter
  contracts.
- Preserve local-first/self-hosted behaviour. No required cloud service.
- Enforce permissions and validation on the server, not only in the UI.
- Encrypt credentials/tokens at rest; never return secrets to the browser.
- Prefer additive migrations and backwards-compatible settings.
- Add focused tests and user/operator documentation with every module.
- Finish each phase with `npm run typecheck`, `npm run build` and `npm test`.

## 1. Foundation, contracts and runtime

> Build a self-hosted TypeScript monorepo with npm workspaces: `@sm/shared`, `@sm/control` and
> `@sm/server`. Add root build/typecheck/test/dev/start scripts, build-info generation, Node 24
> conventions and a Vite React control app. Create shared Zod/TypeScript contracts, configuration
> loading from environment and YAML/JSON files, SQLite initialisation/migrations, structured
> logging, health/system-info endpoints, TLS certificate generation and separate control/display
> listeners. Add the Fastify app skeleton, React shell, Socket.IO rooms for control and outputs,
> static asset serving, error handling and test harness. Keep control HTTPS on 8080 and read-only
> displays on HTTP 8081 by default.

## 2. Identity, permissions, audit, settings and Git persistence

> Implement local authentication: seeded admin, scrypt passwords, database sessions, HTTP-only
> cookies, login/logout/me, rate limiting, passkey/WebAuthn registration and login, user management
> and roles `admin`, `editor`, `operator`, `musician`, `viewer`. Add admin-controlled per-module
> read/write permissions, song-approval permission, reports as read-only and server-side permission
> enforcement. Add the activity log with filters, CSV export and retention. Implement app settings,
> shared settings, encrypted secrets, external-adapter Off/Local/Shared modes, and Git-backed
> repositories for songs, set lists and optional Bibles. Support auto-save, auto-push, pull interval,
> ff-only/merge, startup restore, `settings/shared.json`, conflict-safe imports and local secrets
> that never enter shared data.

## 3. Songs, importers, assets and SongSelect

> Build the song library: create/edit/list/delete, title, alternative titles, author, key, CCLI,
> copyright, approval metadata, lyrics with inline `[C]` chords and `[Verse]` section labels,
> optional inline Markdown, multiple saved verse orders, song history, alternative-version links,
> source references and local-vs-library editing. Add OpenLP/OpenLyrics, ChordPro and plain-text
> folder importers with preview, warnings, footer/CCLI cleanup, duplicate review and editable
> titles. Add OpenLP `songs.sqlite` upload/remote download with source matching and three-way
> re-sync. Add content-addressed song assets (PDF, ChordPro, lyrics, images) with authenticated
> serving, Git/LFS support and export/restore. Build the standalone musician view with service or
> search selection, lyrics, notes and a PDF.js viewer. Add encrypted per-user site credentials,
> SongSelect search/lyrics/ChordPro/lead/vocal downloads, update checks and drop-folder watcher.

## 4. Bible and image library

> Add Bible import and schema detection for MyBible `book`/`verse`, BibleDb `books`/`verses` and
> JSON translations. Sanitise verses and expose translations, books, chapters and passage ranges.
> Support paragraph and line-per-verse layouts, optional verse numbers, short names, add-to-set-list
> and add-to-live actions. Build the image library: folder-tree scanning, search, upload, deletion,
> authenticated asset serving, safe output-token file access and reusable image assets for items,
> backgrounds, Tarp and stingers. Add image-sequence playback and set-list image items.

## 5. Set lists, publishing and service planning

> Build named/dated set lists with ISO dates, optional service times and default names. Support
> song, text, image, Tarp and other item types; add/reorder with drag handles and arrows; per-item
> overrides for title, lyrics/text, format, alignment, key, transpose, verse order, notes, line
> count, stinger and background; local song edits and **Save to song library**; snapshot-safe
> publish revisions and apply after-current/now. Persist queued updates across restarts. Add
> JSON/bundle export-import with song matching and bundled assets, duplicate-safe set-list history,
> archive-on-delete, reports with date ranges and CSV/ODS/PDF/DOC/ODT exports. Add ChurchSuite
> planning credentials, connection test, plan list/preview, song matching and repeatable draft
> import/sync. Add OpenLP remote database download-and-sync.

## 6. Rendering, templates and display outputs

> Implement server-side rendering: page splitting by lines and words, smart 1080p estimates,
> `[---]` soft split hints, chord transposition including slash chords, inline Markdown styling,
> section labels, HTML escaping and safe rich text formats (Markdown, plain, HTML, RST). Add
> output-definition configuration from the Outputs UI: default lower-third, two-thirds, full, stage
> and chords outputs; template selection, aliases, fade duration, background alpha, layout, panel,
> text/content visibility, image limits and optional digital/analogue clocks. Implement HTML/CSS
> template lookup from the set-list repo, templates folder/repo and built-ins. Build the vanilla
> display app with snapshot-on-connect Socket.IO, an output-only socket endpoint, output-token
> checks, legacy `/obs-*` aliases, fullscreen/two-thirds/stage/chords rendering, transitions and
> the full-screen transport override.

## 7. Live session engine and real-time API

> Implement snapshot-based live sessions: start blank, stop, current item/page, queue, next/previous,
> page/item navigation, blank/show, transpose, max lines, footer, quick text, verse-order controls
> and autoplay with Single/Loop/Bounce and delays. Queueing must not change the set list or displayed
> page until selected. Add publish/apply-after-current/now, restart-safe queued updates, keyboard
> shortcuts and a global page-boundary navigation setting. Expose REST and Socket.IO equivalents,
> `live:snapshot`, heartbeat and command events, with server-side permission checks and reconnect
> behaviour. Add the control-app shell: login, current service/state, menus, sidebar/top-bar,
> responsive navigation, permissions-aware routes, toasts, error handling and help entry points.

## 8. Control pages and admin utilities

> Build the full control UI at the current feature level: Live, Songs, Set lists, Bible, Images,
> Outputs, Reports, Archives, DeDupe, Users, Activity, Settings and Help. Include song import and
> asset dialogs, set-list editor and preview, Bible passage composer, output designer, report
> filters/exports, archive bulk restore/delete, duplicate review, user/role/permission management,
> activity filters/CSV, settings panels for account, security, display/print, live controls, Bible,
> library tools, integrations, OBS, AV Bridge, X32, Git/system, branding, fonts and layout. Add a
> built-in operator guide with quick start, live control, publishing, content types, output URLs,
> current shortcuts, troubleshooting and a runtime/system summary. Keep dangerous actions confirmed
> and the dashboard safe.

## 9. Media, branding, stingers, layout and dashboard

> Add the global background library (uploaded images, animated images, seeded CSS/SVG animations and
> a global colour palette), fonts imported by Google family/URL with cached CSS/woff2, branding
> logo and navigation background, and the transition-stinger library with built-in SVG presets and
> uploaded transparent PNG/GIF/WebP/AVIF/SVG files. Resolve stinger overrides in order page → item →
> set list, with explicit `__none__`, and play them only on full/two-thirds when the page key
> changes; commit the new page at 45% and remove the overlay at the full duration. Add the per-user
> dashboard layout editor and admin page-layout mode: draggable navigation order, page-element
> reordering, local/shared layout saves, responsive sidebar/top-bar behaviour and preview sizing.

## 10. Tarp presentations

> Implement Tarp: reusable global themes, presentations, pages and text/image objects with
> normalized coordinates and independent normal/lower-third layouts. Add theme CRUD, seeded themes,
> presentation/library CRUD, aspect selection, page add/duplicate/reorder, dual-view canvas editor,
> drag/resize/snap/layers, per-view placement, styling, backgrounds, visibility, locking, object
> animation timeline, page transitions, clone-from-previous and reduced-motion fallback. Integrate
> Tarp items into set lists and live autoplay; render both views on outputs, lower-third transparent.
> Persist themes/presentations under the set-list Git repo, include them in JSON/bundle export/import
> and the archive flow, and preserve snapshot references for running services.

## 11. MQTT and OBS adapters

> Add MQTT as an Off/Local/Shared external adapter: broker URL/TLS, client ID, encrypted password,
> topic subscriptions, incoming command mappings with source-client filters, payload templates and
> protected-path blocking, outgoing status information and configurable live/menu controls. Add OBS
> as an Off/Local/Shared adapter using obs-websocket: host/protocol/password, page previous/next
> stanzas, a remote-clicker SM/OBS routing toggle for the `r-prev`/`r-next` endpoints, custom
> command buttons with OBS/Transport/Both placement, optional source-name override
> with source selector, scene list preview/program switching, stream controls with confirmation,
> and live program/preview scene colouring. Add an AV Bridge adapter that manages multiple
> AV-WS-Bridge connections and multiple discovered devices per connection, with per-device V-1HD
> controls, X32 slider configuration and generic MIDI event/chord-to-API mappings. Keep the
> standalone MIDI controller adapter for a single generic device. Sync non-secret adapter settings
> in Shared mode; keep passwords/tokens local.

## 12. AV-WS-Bridge hardware bridge

> Build the static Go `AV-WS-Bridge` with a WebSocket server, health/firmware endpoints, MIDI
> transports (Linux ALSA raw MIDI, PipeWire MIDI, serial and TCP relay), JSON command/ack/state protocol, device
> discovery, Linux StatusNotifierItem tray and concurrent multi-device support. Allow repeated
> `-device id=...,model=...,midi=...` definitions, per-device `/ws/<id>` endpoints, a default
> `/ws` endpoint, aggregate health and `/devices`; keep the one-device legacy flags working. Load
> `~/.config/AV-WS-Bridge/config.json` (or `-config <file>`) when no device flags are given,
> create a starter file, use it in the tray, and save manual device selections. Keep configured
> devices present while disconnected, retry MIDI transports, and reconnect automatically after USB,
> serial or TCP loss. Implement the V-1HD model (bank select/program
> change inputs, transformer A/B, A-B fader and output fade) and the X32/M32 model (MIDI ch 1/2/3
> faders/mutes/pans for channels, auxes, FX, buses, matrices, mains and DCAs, running-status-safe
> monitoring). Add a `generic` input model for MIDI foot controllers such as the M-VAVE Chocolate that forwards
> all MIDI events and emits ordered chord events for overlapping presses, plus a `-debug` mode that
> traces raw MIDI RX/TX, parsed events, commands and broadcasts. Add SysEx firmware uploads
> from a native picker/browser page/CLI, progress and locking.
> Add cross-platform static builds, desktop/autostart files, docs, and Service Maestro AV Bridge and
> X32 adapters with Off/Local/Shared modes, encrypted local tokens and Live controls, including
> browser-persisted dynamic X32 faders, mutes and monitored state.

## 13. CLI, API and operator documentation

> Add the dependency-free Python shell CLI for login, control, quick text, status, raw API calls and
> interactive keyboard transport. Document the REST and Socket.IO APIs, authentication, rooms,
> events, reconnect and HTTP equivalents. Add system information with build/host/runtime details and
> enabled major options without secrets. Keep help content, docs, sample commands and troubleshooting
> aligned with every implemented module.

## 14. Packaging, release, archived modules and final verification

> Add Docker/Compose packaging with non-root user, health checks and read-only-root friendliness;
> native Debian/RPM server and CLI packages with systemd, first-run credentials, hosted APT/DNF
> repositories and release bundles; Windows/macOS desktop packages bundling Node and opening the
> browser; and the Bun/Alpine/musl packaging variant. Add GitHub Actions for tests, package builds,
> GHCR images, GitHub releases and package-repository publishing. Preserve archived External
> Presentations and USB Clicker modules in the `archive/presentations-clicker` tag and document
> restore steps. Finish with full typecheck/build/test, Docker and package smoke tests, permissions
> and secret audits, OBS/display/bridge hardware checks, and operator documentation review.
