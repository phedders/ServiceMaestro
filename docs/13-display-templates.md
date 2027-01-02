# Display templates, text formats and preview sizing

Immediate changes implemented on 2026-11-10.

## 1. Output roles and routes

| Role | Canonical route | Aliases | Chords |
| --- | --- | --- | --- |
| Lower-third / main (`lowerthird`) | `/display/lowerthird` | `/obs-main`, `/obs-lower`, `/obs-lowerthird`, `/obs-twothirds` (control origin) | hidden |
| Centered two-thirds | `/display/two-thirds` | `/obs-two-thirds` (control origin) | hidden |
| Full screen (`full`) | `/display/full` | `/obs-mainfull`, `/obs-fullscreen` (control origin) | hidden |
| Stage monitor | `/display/stage` | `/obs-stage` (control origin) | hidden |
| Chords view | `/display/chords` | `/obs-chords` (control origin) | visible |

Control-origin routes take the usual `?token=…` output token. The plain-HTTP display listener is token-free by default; set `SM_DISPLAY_REQUIRE_TOKEN=true` to require the token there too.

These are now **seeded default outputs**, not hard-coded routes. Manage them from the **Outputs** icon in the menu bar. Each output has a stable ID and maps to `/display/<id>`. New installations seed no output aliases; add any required `/display/*` aliases per output in the editor. Existing installations keep aliases already saved. The `/obs-*` compatibility routes remain available on the control origin. Removing an output removes its canonical route and any configured aliases on the display listener.

### Output definitions

An output definition contains:

- ID, label, description, template role, enabled flag and aliases.
- Fade mode (`none`, text-only or whole-template) and duration.
- Background colour and alpha.
- Layout: horizontal/vertical/text alignment, side/top/bottom padding, content max width and height.
- Lower-third panel: on/off, colour/alpha, padding, corner radius, border, max width/height.
- Text overrides: font family, colour, scale multiplier, line height, and independent font weights for the main content, meta/title line and footer.
- Content: current page only or current plus upcoming pages; meta/title, footer, chords, section labels and syllable/chord split visibility.
- Image max height and padding. Blank image values inherit the global/lower-third display settings. The full-screen output defaults to 100% so images fill the screen; other outputs default to 78%.
- Optional **clock overlay**: on/off, style **Analogue (no numbers)**, **Digital 24-hour** or **Digital 12-hour**, font, size in `vw`, colour, one of nine screen positions, shadow/highlight and seconds (digital) or second hand (analogue). The clock is independent of the live content and remains visible while pages are blank or changing, so a stage/confidence monitor can show the speaker the time.
- Optional **NDI / OBS Teleport streaming**: provided by the separate [streamer companion](28-streamer.md), with per-output source name, resolutions, format and network hints.
- Optional **videos**: show/hide video items, show the video item title overlay, and play video audio. Audio defaults on only for the lower-third/main output; all other outputs default to muted.
- Optional **logo / watermark**: a fixed overlay using the branding logo or an image-library file, pinned to any of the eight edge positions (four corners and the top, bottom, left and right centres), with width in `vw`, opacity and a halo/shadow. It is independent of the page content and remains visible while pages are blank or changing.

Definitions use `scope = "shared"` or `scope = "local"`. Shared definitions are written to `settings/shared.json` in the set lists repository and apply to every synced instance. Local definitions stay in this server’s database and are never written to the shared file. The Outputs page lists both and shows their scope.

The display client receives the effective output map with every live snapshot and applies the definition as CSS variables and visibility rules. Template lookup still uses the template role, so existing custom `main`/`two_thirds`/`full`/`stage`/`chords` HTML/CSS overrides continue to work. Changing an output’s template changes the underlying structure; reload an already-open display after that change.

## 2. Templating

Templates are HTML + CSS pairs. The server resolves them per output role and sends them with each live snapshot; the display page injects the template, CSS and content.

### Lookup order

1. per-service templates in the **set lists repo**:
   `templates/<setlist-id>/<role>.html` + `.css`
2. global templates in the **set lists repo**:
   `templates/<role>.html` + `.css`
3. **templates folder**: `SM_TEMPLATES_DIR` (default `/data/templates`)
4. **templates repo**: `<path>/templates/<role>.html` or `<path>/<role>.html`
5. built-in templates in `packages/display/templates`

The first HTML file found wins; CSS is read from the same directory. `full` uses its own whole-screen template and no longer reuses the two-thirds template.

### Files

```
templates/
  main.html / main.css
  two_thirds.html / two_thirds.css
  full.html / full.css          # optional
  stage.html / stage.css
  chords.html / chords.css
```

### Placeholders

Available in HTML:

- `{{content}}` — the rendered page HTML
- `{{footer}}` — footer text (escaped)
- `{{title}}` — current item title (escaped)
- `{{section}}` — page section label (escaped)
- `{{page}}`, `{{pageCount}}` — page numbers
- `{{role}}` — output role
- `{{meta}}` — ` · page / count` suffix for stage/chords

Templates are trusted configuration (admin-controlled). Content is server-rendered and sanitized; text HTML/Markdown/RST is sanitized server-side.

### Fade behaviour

Each output chooses its own fade mode:

- **No fade** — swap immediately.
- **Fade text only** — the default lower-third behaviour; the panel stays visible while its text/footer fade.
- **Fade whole output** — the default for the other outputs; the composed template fades out, swaps and fades back in.

The duration is configured per output. Blanking and idle states still use the template opacity transition. Custom templates should keep the `.sm-template` class and, for lower-third text fading, the `.sm-lowerthird-panel` wrapper.

## 3. Text item formats

The set-list editor has a **Text format** dropdown: **Markdown (default)**, **Plain text**, **HTML** or **reStructuredText**. A legacy `format:`/`type:`/`mode:` header (or YAML front matter) is extracted into the item’s `format` metadata the first time the item is edited/saved, and removed from the body.

Supported forms:

- `type: markdown`, `format: markdown`, `mode: markdown` (also `md`)
- `type: html`
- `type: rst` / `restructuredtext`
- `type: text` / `plain`

Or YAML front matter:

```text
---
type: html
---
<h1>Welcome</h1>
<p>Please stand.</p>
```

Page breaks: `<!-- page -->` / `<!--- page --->` or `<hr class="page-break">`. Plain text and songs also split at the display config’s max lines/words. Rich Markdown/HTML/RST items use explicit page markers as page boundaries.

The song and text editors provide two equivalent page authoring methods: **Insert page marker** writes `<!-- page -->` at the cursor, while **+ Add page box** creates a separate text box per page. Page boxes are joined with the same marker on save, so both methods work together.

Text items also carry a per-item **Alignment** setting: **Left** or **Centre**. The alignment is applied in the rendered page HTML so it works on every output and in the control preview.

Rendering:

- **Markdown** via `marked`
- **RST** via `rst2html`
- **HTML** as provided
- All rich output sanitized with `sanitize-html`: scripts, styles, iframes, event handlers and data URLs are removed; standard headings, lists, tables, code, links and images are allowed.
- Plain text remains escaped and line-based.

### Inline styling

A safe subset of inline CSS is allowed on elements:

`font-size`, `font-weight`, `font-style`, `text-decoration`, `text-align`, `line-height`, `color`, `background-color`.

Examples:

```html
This is <span style="font-size:200%">big</span>.
This is <strong>bold</strong> and <em>italic</em>.
```

The common typo `<style="font-size=200%">big</style>` is also accepted and treated as `<span style="font-size:200%">big</span>`; real `<style>` blocks remain disallowed.

Rich text uses a block container (`.text-html`), not the flex line container used for plain text, so `<strong>`/`<span>` do not introduce line breaks.

## 4. Display config (Live page)

A **Display config** panel on the Live page controls:

- **Global font** — built-in stacks plus Google Fonts imported from the Settings page; used by centered two-thirds and full-screen.
- **Text colour** — default text colour on all text-based presentation views.
- **Global text size** — 50–200% scale for centered two-thirds and full-screen.
- **Font size units** — **Responsive** keeps the built-in `rem`/`vw` clamps; **vmin** sizes display text from the shortest screen edge, which keeps portrait and ultrawide layouts proportional. All built-in templates consume the shared `--sm-output-base-font-size` variable, so custom templates can opt into the same switch.
- **Global background** — none, solid colour, gradient, CSS pattern, background-library preset, image-library file or looping muted video-library file. It is used when the set list/item does not select a background; item/set-list backgrounds take precedence. The lower-third output keeps its transparent background.
- **Lower-third font** — independent font for the lower-third output.
- **Lower-third text size** — independent 50–200% scale for the lower-third output.
- **Default lines per page** — the fallback lines-per-page value used when a set-list item is loaded without a specific setting. Each item can set **Lines / page** to **Default** or a specific number in the set-list editor. Selecting a queued item updates the Transport **Lines / page** display to that item’s setting. Changing the control while an item is live stores the value on the current item; changing it while previewing a queued item updates that item’s pages. Live pages stay unchanged and the current page shows a reload indicator until the operator clicks that page again or selects another page.
- **Max words per page** — a second hard limit; pages split on whichever of max lines or max words is reached first.
- **Lower-third image max height** — percentage of the viewport used as the image height limit (default 30%).
- **Lower-third border padding** — the gap between the viewport bottom and the lower-third text/image area (default 48px). For images it is also subtracted from the maximum height. Images keep their aspect ratio and are never stretched. Text is shown in a dark 80%-opaque rounded panel with a lighter border. The panel remains visible while page text fades between pages, and fades out only for blank/idle states.
- **Honour Show/Blank** — enabled by default. When off, the output ignores the Live transport **Blank/Show** state and keeps showing the current page; it still blanks when there is no live page. Useful for a confidence or stage monitor that should remain visible while the main output is hidden. The page is dimmed and slightly desaturated while blanked so it is clear that it is not currently live. The same treatment applies while the output is showing a queued Stage preview.
- **Smart page splits** — estimates a 1920×1080 landscape frame from the selected font size and limits lines per page to the estimated vertical coverage. Bible text is packed a sentence at a time, so the page break normally falls between sentences rather than through one; a sentence longer than a whole page still has to be split.
- **Smart wrap minimum words** — server-side line wrapping only alters a source line when it contains at least this many words (default 15). Shorter lines are left intact and wrap naturally in the browser.
- **Server smart wrap modules** — choose which content sources use server-side wrapping: Songs, Text and Bible. Bible items are tagged when added from the Bible module or the Set lists Bible panel; untagged text items use the Text setting.

Scope:

- **Text themes** are named presets for the global font, text colour, text size, lower-third font and lower-third text size. Live → display settings can apply a theme to the global values, save the current values as a new theme, update the selected theme or delete it. Each output can also select a theme in the output editor; an output theme replaces the global values for that output, and any output text/font override still wins. Themes are stored in `display_config.themes_json` and travel with shared settings.
- The global font, text colour and size act as defaults/fallbacks. Each output can override its font, colour, scale and line height from the **Outputs** icon in the menu bar. The lower-third defaults to the separate lower-third font and text-size settings.
- Each output has **Show in…** toggles for **Live Previews**, **Outputs Menu** and **Musicians Page**. Live Previews controls the control-page preview switcher and uses the normal output label for compact buttons; Outputs Menu controls `/display/outputs`; Musicians Page controls the Live views row on `/musicians`. The two menu destinations also require a non-empty **Outputs menu title**.
- Each output has an **Outputs menu title**, shown in the `/display/outputs` selector. That page lists enabled outputs with a non-empty title when Show in → Outputs Menu is enabled and opens the chosen output; outputs with an empty title or the toggle off are omitted. When the display listener requires the output token, open it as `/display/outputs?token=…`.
- **Stage and chords** have their own output definitions. Their defaults keep the fixed stage/chords look, with stage hiding chords and chords showing them; either can be changed in Outputs.
- An output can also **Show song files**. Choose a primary file type and a fallback type, for example **Lead sheet** then **Chords file**. A matching asset is shown in a scrollable viewer and that output ignores page changes for as long as the file is displayed. If neither file exists, the output falls back to its normal page view. Changing the template of an output whose design still matches a built-in template also applies that template's layout and page defaults, so a Stage or Chords file output falls back to current-plus-upcoming pages instead of a single full-screen page. Existing file outputs that still have the untouched full-screen design are corrected on upgrade. During Stage preview, outputs with Show previews use the queued song's files.
- Every output has a **Show previews** toggle. It is off by default except for **Stage** and **Chords**. When enabled, the Transport **Stage preview** button toggles the queued set-list item from page 1 on that output while the live item stays unchanged on other outputs. The button is highlighted while a queued preview is available but not shown.
- **Stage and chords default to showing the current page at the top and all following pages of the current queue below it**, so musicians can see what is coming next. The content area scrolls if needed, with scrollbars hidden by default; enable **Show scrollbar** under **Content** in the output editor to reveal one. Lower-third/centered two-thirds/full default to the current page only. Every output can choose either page mode. During a **Next ½** step, stage and chords replace the current page preview with the outgoing and incoming half sections at normal page size, close together, followed by the remaining upcoming pages.
- Page splitting (max lines, max words, smart estimates) and smart wrapping are shared by all outputs; `<!-- page -->` / `<!--- page --->` / `<hr class="page-break">` markers force additional breaks.
- Settings persist in the database and are broadcast to outputs immediately.
- The **Show** button reveals a blank screen. **Selecting a page** shows and fades it in; **selecting a set-list item** only queues its page list and leaves the current output unchanged.

## 4.1 Song text styling and split words

Songs can opt into **inline Markdown styling** metadata. Supported tags include `**bold**`, `*italic*`, `~~strike~~`, `` `code` `` and `==highlight==`.

- Main/two-thirds (and full) render the styling.
- Stage and chords **ignore** the styling, showing plain text.
- Markdown emphasis can span chord tokens, so `*a[Eb]lone*` renders as italic “alone” with the chord preserved inside the emphasis.
- SongSelect/SongPro split words like `can - not` or `sat - is - fied` are wrapped in `.lyric-split` spans, including markers immediately before or after chord tokens. CSS hides those separators on lower-third/centered two-thirds/full/stage (so the words join to `cannot` / `satisfied`) and keeps them visible in the chords view by default. Each output configuration has a **Hide syllable/chord splits** toggle to override that default.

## 4.2 Imported Google Fonts

The Settings page imports a family name or a `https://fonts.googleapis.com/css2?...` URL. The server downloads the CSS and woff2 files into `/data/fonts`, rewrites the URLs to `/display/fonts/<id>/…`, and serves a concatenated `/display/fonts/all.css`. Displays and the control preview therefore work offline after import, and all font requests stay inside the read-only `/display/*` tree.

Font files placed directly in `/data/fonts` (`.ttf`, `.otf`, `.woff`, `.woff2`, including normal subfolders) are detected automatically, grouped by family/weight/style inferred from the filenames, and registered as local fonts. Their generated `@font-face` rules are included in `all.css`; removing the files removes their local entries on the next scan. Local fonts are not added to the shared Google Fonts list.

Downloaded font names, families and original Google Fonts URLs are recorded in `settings/shared.json` in the **set lists repository**, together with team-wide app settings, display styling and the global background palette. Other instances that pull that repository apply those shared settings and show shared fonts that are not cached locally with a **Missing** highlight, a per-font **Download** button, and a bulk **Download missing** action. The shared font list is merged with the local cache, so removing a local font does not erase it from the team’s shared list.

## 5. Blank on session start

Starting a live session now sets `blank: true`. Outputs remain black/transparent until the operator presses **Show** or advances; the preview shows the **BLANK** state.

**Selecting a page** (from the Pages list or dashboard) is an explicit show: `blank` is cleared in the same command and the display fades the selected page in directly.

**Selecting a set-list item** only **queues** that item's page list. It does not change the live output, page, title or blank state; the Pages panel switches to the queued item and the first page is shown only when the operator clicks a page (or uses Show/Next as appropriate). The **Show** button remains for revealing the current live page without changing it.

Each item also has a **+** button in the Live Items panel. It appends that item’s rendered pages to the current live page queue without modifying the set-list entry. Appended pages survive display-config/transpose changes and restart with the session; changing to another item clears the appended queue.

Each page in the Pages panel has an **edit** button. The quick editor shows the raw lyric/text source for that page with a **Rendered text** toggle. Saving can target the current page **queue**, the set-list item, or the source **song/text**. Queue-only edits do not alter the set list and are discarded when that set-list item is reloaded into the queue. A saved page is not sent live immediately: it shows a reload ↻ icon until the operator clicks that page, matching the lines/page reload behaviour. Page overrides replace only the edited page, so the rest of the item keeps its normal pagination. Text items store the override on their set-list item; songs store **Save to song** overrides on the song with set-list overrides taking precedence.

## 6. Preview pane size

The Live page preview is no longer full-width: it sits beside the Transport panel at roughly the same height, with a maximum height of 280 px. The default dashboard layout gives Preview the same grid height as Transport (4 rows); existing saved layouts are unchanged, and **Reset** restores the new default.


## 7. Kiosk browser autoplay

Chromium and Chrome kiosk mode still enforce the browser autoplay policy by
default. A kiosk display with no keyboard or pointer input can therefore block
unmuted audio for video items, video backgrounds and song backing tracks until
the display page is clicked or a key is pressed. Service Maestro detects this
and shows **Audio blocked** in the Live Transport with a prompt to click the
display once; that unlocks playback for the current page session, but a fully
unattended kiosk should allow autoplay at browser start.

### Launch flag

Start the kiosk browser with `--autoplay-policy=no-user-gesture-required`:

```sh
chromium --kiosk \
  --autoplay-policy=no-user-gesture-required \
  "http://<server>:8081/display/full"
```

For a systemd kiosk service, put the same flag in `ExecStart`, for example:

```ini
[Service]
ExecStart=/usr/bin/chromium --kiosk --autoplay-policy=no-user-gesture-required http://lyrics.local:8081/display/full
Restart=always
```

Use the appropriate display URL and output ID (`/display/full`,
`/display/lowerthird`, `/display/two-thirds`, `/display/stage`,
`/display/chords`, or a custom output ID). If `SM_DISPLAY_REQUIRE_TOKEN=true`,
append `?token=…`.

### Managed policy

Alternatively deploy a Chromium/Chrome managed policy. On Linux, create a JSON
file in the browser's managed policy directory, such as
`/etc/chromium/policies/managed/service-maestro-autoplay.json` or
`/etc/opt/chrome/policies/managed/service-maestro-autoplay.json`:

```json
{
  "AutoplayAllowed": true
}
```

To allow only the display listener instead, use `AutoplayAllowlist`:

```json
{
  "AutoplayAllowlist": [
    "http://lyrics.local:8081/*"
  ]
}
```

Restart the kiosk browser after changing the policy. Confirm that the display is
opened on the intended output and that the output has **Play audio for backing
tracks** or **Play video audio** enabled in **Outputs** where required.

### OBS and the streamer

- The bundled `sm-streamer` launches its Chromium capture with
  `--autoplay-policy=no-user-gesture-required`, so NDI, OBS Teleport and
  Chromecast captures do not need this kiosk flag.
- For OBS Browser Sources, test a backing track or video with audio. If the OBS
  embedded browser blocks autoplay, launch OBS with the same Chromium flag or
  use the streamer as the capture source.
