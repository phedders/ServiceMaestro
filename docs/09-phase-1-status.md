# Phase 1 status — walking skeleton

Implemented and verified on 2026-11-10. This is the working foundation described in [02-architecture.md §14](02-architecture.md#14-phased-delivery).

## What runs

```sh
npm install
npm run build
SM_ADMIN_PASSWORD='change-me' npm start
# https://localhost:8080  (self-signed certificate generated in data/ssl unless supplied)
```

- Login: seeded `admin` / `SM_ADMIN_PASSWORD`.
- Displays: `/display/lowerthird`, `/display/full`, `/display/stage` and `/display/chords`, with optional per-output aliases, `?token=dev-output`. A read-only listener on `SM_DISPLAY_PORT` (default `8081`) serves only the `/display/*` tree; `/obs-*` compatibility aliases remain on the control port.
- Docker image builds and runs as UID 10001; health check passes.

## Implemented

| Area | What is in place |
| --- | --- |
| Auth | Local users, scrypt hashes, DB-backed sessions, HTTP-only cookie, roles (`admin`, `editor`, `operator`, `musician`, `viewer`) |
| Audit log | Persistent SQLite activity log for logins, content changes, live commands, exports and account actions; admin filters, CSV export and local configurable retention (default keep forever) |
| Permissions | Admin-controlled per-module read and write permissions plus a separate song-approval permission; read access hides modules and pages, write access enables changes and live operation only where read access exists, and only approvers can tick a song's Approved field; Reports is a read-only module; the server enforces both read, write and song approval |
| Songs | Create/edit/list/delete; global text or regular-expression title filter for duplicate and alternative matching; title, alternative titles, author, key, CCLI, copyright, Approved/Approved by metadata, lyrics with inline `[C]` chords and `[Verse 1]` labels; optional inline Markdown styling; semicolon-separated verse orders with draggable page-name chips and per-chip removal/reordering; multiple saved verse orders; SongSelect instruction detection with optional italic `(repeat)`/`(x2)` notes, ignoring instructions already wrapped in Markdown/RST/HTML markup; add to current setlist or live session; expandable set-list history including archived lists; known alternative versions are stored as song links, maintained from the song editor and De-duplicate page, shown as **Designated alternatives** before **Possible lookalikes** in the set-list ALT chooser, and excluded from duplicate suggestions; the ALT chooser can mark or unmark known links |
| Library import | Folder scan for OpenLP XML, ChordPro and plain text; preview + warnings; duplicate CCLI/title review with skip/replace/duplicate (editable title and alternative titles); OpenLP `verseOrder` and ChordPro comment sections honoured; legal footers/bar markers removed. OpenLP `songs.sqlite` upload or remote-URL download with source-based matching, new/changed review and duplicate-free re-sync using a stored previous-snapshot three-way merge that preserves local edits and reports conflicts; OpenLP verse labels keep the concatenated `type`+`label` page IDs (`v1`, `c1`) so lyrics and `verse_order` stay aligned; songs keep a visible **source** and source reference, with an optional fixed **Approved by** string for applied songs |
| Bible | Schema detection for MyBible `book`/`verse`, BibleDb `books`/`verses` and JSON; sanitised verses; translation/book/chapter/from-to UI; **Add to current setlist** and **Add to live page queue** |
| Scores/tabs | Per-song asset upload (PDF, ChordPro, lyrics, image); authenticated file route; content-addressed assets stored beside song JSON in the songs Git repository (with optional automatic Git LFS) and restored on import; standalone `/musicians` page with Live views buttons, service list or song search/dropdown, lyrics, notes and PDF.js viewer (page nav, zoom, fit-to-width) |
| Images | Folder-tree browser for `SM_IMAGES_DIR`, global search, upload from Images page or set-list editor, image set-list items rendered on live outputs, safe output-token file serving |
| Videos | Folder-tree browser for `SM_VIDEOS_DIR`, global search, upload/delete, video set-list items and live quick playback, HTTP range serving on outputs for seeking |
| Set lists | Named/dated services with ISO `YYYY-MM-DD` dates and `YYYY-MM-DD-` default names; songs and text items; arrow/drag-handle reorder; inline preview then edit title, lyrics/text, format, alignment, key, transpose, per-item verse order with draggable page-name chips plus Default/named order selection and notes; song edits local by default with **Save to song library**; **Send to live session** when the set list is live; published revisions; delete prompts offer archive as the highlighted option |
| Reports | Date-range song-usage table across active and archived set lists with uses, distinct services, archived counts, first/last used and dates; CSV, ODS, PDF, DOC and ODT export; own read-only module permission |
| Display config | Live-page font/colour/size/max-lines/max-words/smart-page-split panel; styles apply to lower-third/centered two-thirds, stage/chords fixed; 1080p coverage estimate avoids overflow |
| Fonts/settings | Settings page imports Google Fonts by family/URL; CSS and woff2 cached in `/data/fonts`; ChurchSuite credential status and connection test; Git repository status plus runtime auto-commit/auto-push/pull-interval/merge settings; configurable live keyboard shortcuts; global page-boundary navigation setting; global OpenLP remote database URL with locally stored HTTP Basic credentials and download-and-sync action |
| Song downloads | Encrypted per-user site credentials with optional server fallback; SongSelect search, lyric preview, lyrics/ChordPro/lead/vocal downloads, song/asset import and per-song update checks; SongSelect drop-folder watcher |
| ChurchSuite | Planning API credentials and connection test; dedicated ChurchSuite page lists published/draft plans by date, previews service items, matches local songs by title/alternative title and creates draft set lists with text placeholders for unmatched service items |
| Export/import | Reference JSON and self-contained ZIP bundles (songs/text/assets); preview then import as a new draft, with song matching by CCLI/title |
| Git local persistence | Songs/setlists written to local Git repos and committed; `autoSave`/`autoPush` configurable (default true); optional remotes, startup import/export, pull interval; Bibles repo optional (LFS in container) |
| Live sessions | Snapshot-on-start; starts blank; page selection shows/fades; item selection only queues pages with a yellow not-yet-live preview state; **+** appends an item’s pages to the current live queue without changing the set list; publish/apply after-current or now; queued updates survive restarts; next/prev, page/item navigation, blank, transpose, max lines, Transport verse-order chips with set-list/song/generated sources plus Default and named song orders, footer, quick text |
| AV Bridge control | Off/local/shared adapter for multiple AV-WS-Bridge connections and multiple devices per connection; per-type V-1HD Live controls, X32 slider configuration and generic MIDI event/chord-to-API mappings; the bridge also sends SysEx firmware uploads from the tray or `/firmware`, supports multiple concurrent devices, and loads a `~/.config/AV-WS-Bridge/config.json` device config with automatic reconnect |
| X32 audio control | Off/local/shared adapter for a Behringer X32/M32 via the AV-WS-Bridge `x32` model (one bridge can host multiple devices); monitors MIDI faders, mutes and pans and provides browser-persisted dynamic sliders for selected channels, DCAs, matrices, buses, auxes, FX returns and mains |
| MIDI controller | Off/local/shared adapter for an AV-WS-Bridge `generic` MIDI controller device (for example an M-VAVE Chocolate); discovers bridge devices, streams every MIDI event including ordered chord events, and maps event/chord selectors to Service Maestro API endpoints |
| Mixer Maestro | Service Maestro issues short-lived HS256 assertions and Mixer Maestro grants derived from role/module permissions, with optional per-user overrides; an embedded Mixer Maestro workspace is available when `SM_MIXER_MAESTRO_URL` is configured. Reverse proxy, WebSocket auth and Mixer Maestro-side verification remain outstanding. |
| OBS control | OBS is an off/local/shared adapter like MQTT. Settings → OBS Control stores the obs-websocket host, password, ws/wss protocol, editable Page Previous/Next vendor stanzas, optional source-name override and ordered custom command buttons with OBS controls/Transport/Both placement; when override is enabled the Live page OBS controls show a source selector (`current`, `interact` and OBS browser sources); the Transport **Forward to OBS-Browser** toggle turns red and pulsing, sends page previous/next to the `obs-browser-hid` browser source instead of moving the live queue, and the separate **R-Clicker 2** SM/OBS toggle routes the `/api/live/r-prev` and `/api/live/r-next` remote-clicker endpoints to the live queue or the OBS Browser HID Left/Right keys, and **Forward to OBS-Browser** overrides that selector so r-prev/r-next follow the same OBS path as Page Previous/Next; custom command buttons support UI groups and a never/on/off/always verification popup driven by live OBS stream, record, virtual-camera, replay-buffer and scene state; stream-control buttons follow OBS stream status; scene buttons read from the OBS scene list select the preview scene in Studio Mode or switch the program scene directly, and are coloured red/green from live program/preview scene events |
| Display templates | main, two-thirds, full, stage, chords; HTML/CSS lookup from set-list repo, templates folder/repo or built-ins; fade in/out |
| Rich text | Format dropdown (Markdown default, plain, HTML, RST); legacy headers extracted into metadata; per-item left/centre alignment; inline page markers or multiple page boxes; sanitised render, page breaks; `[---]` soft split hints on song/plain-text pages via **Insert split hint**, used only when the page exceeds the lines/page limit |
| Song presentation | Optional inline Markdown styling ignored on stage/chords; SongSelect/SongPro `-` split-word joins on presentation views |
| Outputs | Configurable shared/local output definitions from the **Outputs** icon in the menu bar (defaults: lower-third, two-thirds, full, stage, chords); per-output template, aliases, fade, background alpha, layout, panel, text, content visibility, image limits, optional digital/analogue clock overlay, an optional corner or edge-centre logo/watermark with opacity and halo, and optional NDI / OBS Teleport streaming through a separate streamer companion; vanilla HTML/CSS/JS; snapshot-on-connect over Socket.IO; output-only `/display/socket.ro.io`; read-only display listener with all assets under `/display/*`; legacy `/obs-*` aliases on the control port |
| Help | Built-in operator guide covering quick start, live control, publishing, content types, OBS output URLs, current shortcuts and troubleshooting, plus a running-system summary with version, git build source, host/runtime details and major enabled options |
| Layout | Collapsible sidebar, optional top-bar navigation, automatic top-bar layout on small screens; admin layout mode makes the navigation tabs draggable, with a Settings summary and local or shared navigation-order saves |
| Integration pages | MQTT, OBS, X32, AV-WS-Bridge and MIDI controller sections each have a **Show in** multiselect for **Live**, **Automate** and their own page. Automate appears only when an integration is assigned to it; each integration page appears only when that adapter is enabled and its Self page is selected, with the choice saved alongside the integration settings. |
| Dashboard | Page temporarily hidden from navigation — its widgets changed live output and need a safer design. Layout service remains for later work. |
| Rendering | Server-side page splitting by lines/words with smart 1080p estimates, chord transposition (slash chords), HTML escaping, section labels |
| Container | Multi-stage Dockerfile, Compose, non-root user, health check, read-only-root-friendly layout |

## API summary

```
POST /api/auth/login | logout          GET  /api/auth/me
GET/POST/PATCH/DELETE /api/songs…
POST /api/songs/alternative | /alternative/remove
GET  /api/songs/alternative-groups    GET /api/songs/:id/alternatives
GET/POST/PATCH/DELETE /api/setlists…  POST /api/setlists/:id/items
POST /api/setlists/:id/items/:itemId/save-to-inventory
POST /api/setlists/:id/reorder       GET /api/setlists/:id/revisions
POST /api/setlists/:id/publish
GET  /api/setlists/:id/export        POST /api/setlists/import[/preview]
GET  /api/live                        POST /api/live/start
POST /api/live/command                POST /api/live/quick-text
POST /api/live/apply                  POST /api/live/stop
GET/PUT/POST /api/dashboard/layout…
GET  /api/bible/translations|books|chapter|passage
POST /api/bible/reload
GET  /api/fonts                      POST /api/fonts/import      DELETE /api/fonts/:id
GET  /api/integrations/churchsuite/status
POST /api/integrations/churchsuite/test
GET  /api/integrations/churchsuite/plans[/:id/items]
GET  /api/songs/:id/assets          POST /api/songs/:id/assets (multipart)
GET  /api/assets/:id/file           DELETE /api/assets/:id
GET  /musicians                      standalone read-only musician view
```

Socket.IO: `live:snapshot` events to `control` and `outputs` rooms; commands over REST (socket commands also accepted).

## Deliberate Phase 1 shortcuts

- **Set list revisions** are represented by the **live session snapshot** rather than a full revision table. Editing a set list cannot affect a running service; publishing/applying revisions is still to come.
- **One shared output token** (`SM_OUTPUT_TOKEN`), no per-output tokens or presence yet.
- **One seeded admin**; user management UI is not built.
- **Song versions/arrangements** are not yet immutable; a song has one lyrics field plus a verse-order override.
- **Dashboard** is temporarily hidden from the navigation because its widgets changed live output; its personal-layout service remains for a safer Phase 2 redesign.
- **Chord rendering** is inline in the chords view; the stage view shows lyrics only. A proper two-row chord layout is a later refinement.
- **No CSRF tokens** or per-output auth yet; do not expose the app directly to the public internet.

## Verification

```sh
npm run typecheck
npm run build
npm test          # render, importer, Bible, verse-order, text-format, page-marker, smart-split and transfer tests (29 tests)
```

Manual smoke test used: login → create song → add named verse orders and inline Markdown metadata → import/export song and set-list metadata → create set list → add song/text with a legacy format header → edit format and verse order → drag items by handle and arrows → click item preview to edit title/lyrics locally → save to song library → start live (blank) → show/select page (reveals and fades) → display `/display/two-thirds`, `/display/stage` and `/display/chords` from templates → configure font/colour/size/max-lines/max-words/smart splitting → verify long Bible text wraps into multiple pages and split words join on main/stage but stay split on chords → markdown quick text with page markers → Bible add to current setlist and add to live session → import Google Font and verify local CSS/font files under `/data/fonts` → toggle sidebar/top-bar layout → ChurchSuite status/test with configured credentials → restart server (state restored) → scan/import sample songs → upload vocal/lead PDF assets → standalone `/musicians` set list list, lyrics and PDF.js viewer/zoom/page nav → publish revision → apply after-current/now → export JSON/bundle → import as new draft with assets → local Git repos created and committed → restart with a fresh DB rebuilt songs/set lists from Git → Docker build/run.

## Next

1. Remote sync hardening and conflict UI.
2. Immutable song versions/arrangements.
3. Dynamic text themes.
4. Dashboard publish and re-enable, then Yjs co-editing; the widget palette is implemented in the hidden editor.
5. Site scraping adapters and CCLI reporting.
6. ChurchSuite planning sync refinement (review/override mappings, re-sync diffs) — see [10-churchsuite-sync.md](10-churchsuite-sync.md).
