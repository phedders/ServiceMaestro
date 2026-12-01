import { useEffect, useState } from "react";
import type { SystemInfo } from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";
import {
  SHORTCUT_CHANGE_EVENT,
  SHORTCUT_LABELS,
  formatShortcut,
  loadKeyboardShortcuts,
  type KeyboardShortcuts,
} from "../keyboard";

const QUICK_LINKS = [
  { id: "system", label: "Running system" },
  { id: "quick-start", label: "Quick start" },
  { id: "live", label: "Live control" },
  { id: "setlists", label: "Set lists" },
  { id: "reports", label: "Reports" },
  { id: "items", label: "Songs, text & images" },
  { id: "outputs", label: "Outputs / OBS" },
  { id: "tools", label: "More tools" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "troubleshooting", label: "Troubleshooting" },
];

function formatSystemTime(value: string | null): string {
  if (!value) return "Unknown";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function HelpPage({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { songSelectEnabled, churchSuiteEnabled, mqttEnabled } = useAdapters();
  const [shortcuts, setShortcuts] = useState<KeyboardShortcuts>(loadKeyboardShortcuts);
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [systemError, setSystemError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .systemInfo()
      .then((info) => {
        if (!cancelled) setSystemInfo(info);
      })
      .catch((error) => {
        if (!cancelled) {
          setSystemError(
            error instanceof ApiError ? error.message : "Could not load system information",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const refresh = () => setShortcuts(loadKeyboardShortcuts());
    window.addEventListener(SHORTCUT_CHANGE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(SHORTCUT_CHANGE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  return (
    <div className="help-page">
      <section className="panel help-hero">
        <div>
          <span className="badge">Operator guide</span>
          <h2>Help &amp; quick reference</h2>
          <p className="muted">
            Plan a service, take it live and keep the lower-third, full-screen, stage and chord
            outputs in sync. Hover any button for a reminder of what it does.
          </p>
        </div>
        <nav className="help-links" aria-label="Help sections">
          {QUICK_LINKS.map((link) => (
            <a
              key={link.id}
              className="button ghost small"
              href={`#${link.id}`}
              title={`Jump to ${link.label.toLowerCase()}`}
            >
              {link.label}
            </a>
          ))}
        </nav>
      </section>

      <section id="system" className="panel help-section system-info-section">
        <div className="panel-heading">
          <div>
            <h2>Running system</h2>
            <p className="muted">
              The build, host and major options active on this Service Maestro instance.
            </p>
          </div>
          {systemInfo && <span className="badge">v{systemInfo.version}</span>}
        </div>
        {systemError ? (
          <p className="muted">{systemError}</p>
        ) : !systemInfo ? (
          <p className="muted">Loading system information…</p>
        ) : (
          <div className="system-info-grid">
            <article className="system-info-card">
              <h3>Build</h3>
              <dl className="system-info-list">
                <div>
                  <dt>Version</dt>
                  <dd>{systemInfo.version}</dd>
                </div>
                <div>
                  <dt>Git source</dt>
                  <dd>
                    {systemInfo.build.shortCommit ? (
                      <>
                        <code title={systemInfo.build.commit ?? undefined}>
                          {systemInfo.build.shortCommit}
                        </code>
                        {systemInfo.build.ref && (
                          <span className="muted"> · {systemInfo.build.ref}</span>
                        )}
                      </>
                    ) : (
                      "Not recorded"
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Branch</dt>
                  <dd>{systemInfo.build.branch ?? "Unknown"}</dd>
                </div>
                <div>
                  <dt>Built</dt>
                  <dd>{formatSystemTime(systemInfo.build.builtAt)}</dd>
                </div>
              </dl>
            </article>
            <article className="system-info-card">
              <h3>Host</h3>
              <dl className="system-info-list">
                <div>
                  <dt>Running method</dt>
                  <dd>{systemInfo.runtime.method}</dd>
                </div>
                <div>
                  <dt>Operating system</dt>
                  <dd>{systemInfo.runtime.os}</dd>
                </div>
                <div>
                  <dt>Runtime</dt>
                  <dd>
                    {systemInfo.runtime.name} {systemInfo.runtime.version}
                  </dd>
                </div>
                <div>
                  <dt>Architecture</dt>
                  <dd>
                    {systemInfo.runtime.platform} / {systemInfo.runtime.arch}
                  </dd>
                </div>
                <div>
                  <dt>Ports</dt>
                  <dd>
                    Control {systemInfo.ports.control} · Display {systemInfo.ports.display}
                  </dd>
                </div>
              </dl>
            </article>
            {systemInfo.obs && (
              <article className="system-info-card">
                <h3>OBS connection</h3>
                <dl className="system-info-list">
                  <div>
                    <dt>Adapter</dt>
                    <dd>
                      {systemInfo.obs.mode === "shared"
                        ? "Shared"
                        : systemInfo.obs.mode === "local"
                          ? "Local"
                          : "Off"}
                    </dd>
                  </div>
                  <div>
                    <dt>Address</dt>
                    <dd>
                      {systemInfo.obs.host ? (
                        <code>
                          {systemInfo.obs.protocol}://{systemInfo.obs.host}
                        </code>
                      ) : (
                        "Not configured"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Connection</dt>
                    <dd>
                      {systemInfo.obs.connected
                        ? "Connected"
                        : systemInfo.obs.host
                          ? "Not connected"
                          : "Not configured"}
                    </dd>
                  </div>
                  <div>
                    <dt>Stream</dt>
                    <dd>{systemInfo.obs.streaming ? "Streaming" : "Idle"}</dd>
                  </div>
                  {systemInfo.obs.obsVersion && (
                    <div>
                      <dt>OBS version</dt>
                      <dd>{systemInfo.obs.obsVersion}</dd>
                    </div>
                  )}
                  {systemInfo.obs.webSocketVersion && (
                    <div>
                      <dt>WebSocket version</dt>
                      <dd>{systemInfo.obs.webSocketVersion}</dd>
                    </div>
                  )}
                  {systemInfo.obs.lastConnectedAt && (
                    <div>
                      <dt>Last connected</dt>
                      <dd>{formatSystemTime(systemInfo.obs.lastConnectedAt)}</dd>
                    </div>
                  )}
                  {systemInfo.obs.lastError && (
                    <div>
                      <dt>Last error</dt>
                      <dd className="danger-text">{systemInfo.obs.lastError}</dd>
                    </div>
                  )}
                </dl>
              </article>
            )}
            <article className="system-info-card system-info-options">
              <h3>Major options</h3>
              <div className="system-option-list">
                {systemInfo.options.map((option) => (
                  <span
                    key={option.label}
                    className={`system-option ${option.state}`}
                    title={`${option.label}: ${option.value}`}
                  >
                    <strong>{option.label}</strong>
                    <span>{option.value}</span>
                  </span>
                ))}
              </div>
            </article>
          </div>
        )}
      </section>

      <section id="quick-start" className="panel help-section">
        <div className="panel-heading">
          <div>
            <h2>Service-day quick start</h2>
            <p className="muted">The normal flow from planning to the first live lyric.</p>
          </div>
        </div>
        <ol className="help-steps">
          <li>
            <strong>Build the set list.</strong> Open <em>Set lists</em>, create or select the
            service, then add songs, images and text in the order you need them.
          </li>
          <li>
            <strong>Check the outputs.</strong> Load the display URLs in OBS or a browser and confirm
            the token is accepted. The output shows a blank screen until the session starts.
          </li>
          <li>
            <strong>Start the session.</strong> Open <em>Live control</em>, choose the set list and
            <em> Live</em> or <em>Rehearsal</em>, then press <strong>Start session</strong>.
          </li>
          <li>
            <strong>Show the first page.</strong> In <em>Transport</em>, press <strong>Next</strong>,
            or click a page in the <em>Pages</em> panel. <strong>Blank</strong> hides everything
            instantly.
          </li>
          <li>
            <strong>End cleanly.</strong> Use <strong>End session</strong> in the top bar when the
            service is finished.
          </li>
        </ol>
      </section>

      <section id="live" className="panel help-section">
        <div className="panel-heading">
          <div>
            <h2>Live control</h2>
            <p className="muted">Everything that changes the current output.</p>
          </div>
        </div>
        <div className="help-grid">
          <article className="help-card">
            <h3>Transport</h3>
            <ul className="help-list">
              <li>
                <strong>Previous / Next</strong> moves by page and crosses into the previous or next
                item at the end of an item, depending on the live-navigation setting.
              </li>
              <li>
                <strong>Blank / Show</strong> hides or reveals the output without ending the session.
              </li>
              <li>
                <strong>Forward to OBS-Browser</strong> turns bright red and pulses while active.
                In that mode <strong>Previous</strong> and <strong>Next</strong> are sent to the
                OBS <code>obs-browser-hid</code> source as <code>Left</code> and <code>Right</code>{" "}
                key presses instead of changing the live page queue. Enable OBS as a Local or
                Shared external adapter, then configure the host, password, page instructions and
                extra command buttons under <strong>Settings → OBS Control</strong>. Enable the
                source-name override there to show the source selector with the{" "}
                <strong>OBS controls</strong> on the Live page; it lists{" "}
                <code>current</code>, <code>interact</code> and browser sources read from OBS.
                Each extra button can appear in the OBS controls panel, the Transport, or both,
                and can be reordered by dragging. Scene buttons can be added from the OBS scene
                list: in Studio Mode they select the preview scene, otherwise they switch the
                program scene directly. Scene buttons are coloured red for the program scene and
                green for the preview scene, updating live from OBS scene events.
              </li>
              <li>
                <strong>Next ½</strong> scrolls fullscreen and lower-third outputs up by half a page
                and reveals the top half of the next page. Repeating it continues through the item
                in half-page steps, including scrolling the final page to the top before the full
                last page. Stage and chords outputs show the same half-step as a close pair of
                half sections when they are set to preview upcoming pages.
              </li>
              <li>
                <strong>Transpose</strong> changes the current song by semitones.
              </li>
              <li>
                <strong>Lines / page</strong> changes automatic page splitting for the current
                item and stores the value on that set-list item. Selecting a queued set-list item
                updates the transport to that item’s saved or default value. The current page is
                marked out of date until you click it again or select another page. Items use their
                own <strong>Lines / page</strong> metadata from the set-list editor, otherwise
                <strong>Display config → Default lines / page</strong>.
              </li>
              <li>
                <strong>Verse order</strong> shows draggable page names for the current song or the
                selected queued set-list item. It uses the set-list override first, then the song
                default, otherwise a green generated list from the item’s pages. <strong>Default</strong>{" "}
                and the song’s named verse orders are listed below and can be applied to the item.
                Drag chips to reorder, use the bin to remove one, and the order is stored on that
                set-list item.
              </li>
              <li>
                <strong>Stage preview</strong> is available after selecting a queued set-list item
                that is not live yet. The Pages queue and the Stage preview button turn yellow to
                show the preview is not live. It toggles the queued item from page 1 on outputs with{" "}
                <strong>Show previews</strong> enabled, without changing fullscreen or other
                outputs. Show previews is on by default for Stage and Chords; it turns off
                automatically when the queued item goes live. The button highlights while a
                queued preview is available but not currently shown.
              </li>
              <li>
                <strong>Transition</strong> chooses <strong>Fade</strong> or <strong>Scroll</strong>
                for fullscreen page changes. Other outputs use their own transition setting on the
                <strong>Outputs</strong> page, opened from the display icon in the menu bar. Scroll
                applies only to consecutive pages; jumps
                always fade.
              </li>
              <li>
                <strong>Bible verses</strong> hides or shows the superscript verse numbers on
                Bible paragraph pages without changing the saved passage.
              </li>
            </ul>
          </article>
          <article className="help-card">
            <h3>Items and pages</h3>
            <ul className="help-list">
              <li>
                Click an <strong>item</strong> to preview its page list in the Pages panel without
                sending it live.
              </li>
              <li>
                Press the item&apos;s <strong>Live</strong> button to take it live immediately from
                its first page.
              </li>
              <li>
                Press the item&apos;s <strong>+</strong> button to append its pages to the current
                live queue.
              </li>
              <li>
                If <strong>Settings → Song approval</strong> is set to <strong>Warning</strong> or
                <strong> Required</strong>, adding an unapproved song without song-approval
                permission asks for confirmation or is blocked.
              </li>
              <li>
                Click a <strong>page</strong> to show it immediately.
              </li>
              <li>
                Each page has an <strong>edit</strong> (✎) button. Edit the raw lyric/text source,
                switch to <strong>Rendered text</strong> to preview it, then save the change to the
                current page queue, the set-list item, or the source song/text. A queue-only change
                is discarded when that set-list item is reloaded into the queue. The page shows a
                reload ↻ icon until you click it, so the change is not sent live by accident.
              </li>
              <li>
                <strong>Fullscreen version</strong> in the Pages heading hides chord symbols and
                shows syllable split hyphens. It is on by default and only changes the preview.
              </li>
              <li>
                A queued revision is shown in the banner and waits until the current item finishes
                before applying.
              </li>
            </ul>
          </article>
          <article className="help-card">
            <h3>Quick text and footer</h3>
            <ul className="help-list">
              <li>
                <strong>Quick text</strong> appends to the live page queue, becomes active
                immediately and is not saved to the set list. Ctrl/⌘ + Enter sends it.
              </li>
              <li>
                <strong>Footer</strong> adds optional text beneath the current item; press Enter or
                <strong> Set</strong> to broadcast it.
              </li>
            </ul>
          </article>
          <article className="help-card">
            <h3>Display config</h3>
            <ul className="help-list">
              <li>
                Font, text colour, text size and smart page splitting apply to the lower-third,
                centered two-thirds and full-screen outputs.
              </li>
              <li>
                Server smart wrap can be enabled for Songs, Text and Bible independently. It only
                splits lines at or above the configured minimum word count (default 15); shorter
                lines wrap naturally in the browser.
              </li>
              <li>
                Lower-third text is shown in a dark 80%-opaque rounded panel, anchored to the bottom
                with the configured border padding. The panel stays constant between page changes
                and fades only when the output is blank or idle. Images use the same bottom padding.
              </li>
              <li>
                Stage and chord outputs keep their fixed readable style.
              </li>
              <li>
                Press <strong>Save display config</strong> to broadcast the settings to every output.
              </li>
            </ul>
          </article>
        </div>
      </section>

      <section id="setlists" className="panel help-section">
        <div className="panel-heading">
          <div>
            <h2>Set lists and publishing</h2>
            <p className="muted">
              Editing a set list never changes a live session until you publish and apply it.
            </p>
          </div>
        </div>
        <div className="help-table-wrap">
          <table className="help-table">
            <thead>
              <tr>
                <th>Action</th>
                <th>What happens</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <strong>Publish</strong>
                </td>
                <td>
                  Saves a numbered revision. The current live output and the live snapshot stay
                  unchanged.
                </td>
              </tr>
              <tr>
                <td>
                  <strong>Send to live session</strong>
                </td>
                <td>
                  Replaces the live snapshot immediately with this draft. Use with care during a
                  service.
                </td>
              </tr>
              <tr>
                <td>
                  <strong>Add to live</strong>
                </td>
                <td>
                  Publishes the draft and applies it automatically after the current live item
                  finishes. This is the safe option during a service.
                </td>
              </tr>
              <tr>
                <td>
                  <strong>Start live</strong>
                </td>
                <td>
                  Starts a new live or rehearsal session when this set list is not already live.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="help-grid help-grid-spaced">
          <article className="help-card">
            <h3>Building the list</h3>
            <ul className="help-list">
              <li>Add songs from the searchable library, upload or select images, or author text.</li>
              <li>Reorder with the arrow buttons or drag the handle.</li>
              <li>
                Click an item to edit its title, content, key, transpose, verse order and notes.
              </li>
              <li>
                <strong>Save in set list</strong> keeps song edits inside this set list.{" "}
                <strong>Save to song library</strong> updates the shared song for future services.
              </li>
              <li>
                <strong>Big Print</strong> and <strong>Chords Print</strong> export PDF, Word (DOCX)
                or OpenDocument (ODF). Big Print also supports portrait, landscape and a
                saddle-stitch booklet with two A5 pages per landscape A4 side. Both default to bold
                text and italic choruses; repeated identical choruses become a
                <code>&lt;CHORUS&gt;</code> placeholder.
              </li>
              <li>
                Song items have an <strong>ALT</strong> button for locally stored versions with
                similar titles. Known alternatives are listed first, followed by automatic title
                matches. Compare metadata and lyric differences before switching versions.
              </li>
            </ul>
          </article>
          <article className="help-card">
            <h3>Share, import and recover</h3>
            <ul className="help-list">
              <li>
                <strong>Export JSON</strong> is a lightweight reference; <strong>Export bundle</strong>
                includes songs and attached assets.
              </li>
              <li>Importing file data always creates a new draft and never changes a live service.</li>
              <li>
                Published revisions remain available in the set-list details panel for reference.
              </li>
            </ul>
          </article>
        </div>
      </section>

      <section id="items" className="panel help-section">
        <div className="panel-heading">
          <div>
            <h2>Songs, text &amp; images</h2>
            <p className="muted">Content-specific tips and syntax.</p>
          </div>
        </div>
        <div className="help-grid">
          <article className="help-card">
            <h3>Songs</h3>
            <ul className="help-list">
              <li>
                Put chords in square brackets directly before the syllable:
                <code>a[C]mazing</code>.
              </li>
              <li>
                Library and list search boxes ignore case and accents, so <code>cafe</code> finds
                <code>Café</code>.
              </li>
              <li>
                <code>[Verse 1]</code> on its own line becomes a section label. Blank lines separate
                sections.
              </li>
              <li>
                Optional Markdown styling supports <code>**bold**</code>, <code>*italic*</code>,
                <code> ~~strike~~</code> and <code>==highlight==</code> on the lower-third and
                centered two-thirds outputs.
              </li>
              <li>
                Named verse orders are saved with the song and can be selected per set-list item.
                The set-list item editor lists <strong>Default</strong> plus the song’s named orders.
                Verse orders use semicolons between page names, so SongSelect labels such as
                <code>Verse 1</code> stay intact. Drag page-name buttons into the order, drag chips
                to reorder them, and use the bin to remove one.
              </li>
              <li>
                SongSelect imports and ChordPro updates offer to fix lowercase chord roots such as
                <code>[c]</code> and <code>[am]</code>. Use <strong>Fix lowercase chords</strong>
                beside <strong>Fix page names</strong> to fix one song, or scan the whole library in
                <strong> Settings → Lowercase chords</strong>.
              </li>
              <li>
                Use <strong>Preview as fullscreen output</strong> at the top of the song editor to
                render the current lyrics, verse order and key with the configured fullscreen
                output. Step through pages in the preview or open it fullscreen.
              </li>
              <li>
                SongSelect performance directions such as
                <code>(Last time to Chorus 1b)</code> are detected in the song editor. Review them to
                remove the instruction text and, where possible, apply a suggested verse order.
                Simple repeats such as <code>(repeat)</code> or <code>(x2)</code> can instead be
                kept as italic Markdown notes. Instructions already wrapped in Markdown, RST or
                simple HTML emphasis are left alone and are not reported as new instructions.
              </li>
              <li>
                Import from folder scans OpenLP XML, ChordPro and plain-text files. Upload an
                OpenLP <code>songs.sqlite</code> in <strong>Import from OpenLP database</strong> to
                review new and changed songs before applying a duplicate-free sync. Set a remote
                HTTP(S) URL in <strong>Settings → OpenLP database sync</strong> to download it from
                there instead; <strong>Download &amp; sync now</strong> applies changes immediately,
                while <strong>Download from URL</strong> in Songs opens the review first. Add a
                username/password, or paste a URL containing them, in Settings; credentials are
                stored locally and removed from the shared URL. OpenLP verse labels are kept as the
                combined type and label (for example <code>v1</code>, <code>c1</code>) so the lyrics
                and imported verse order match. An optional
                <strong> Set approved by</strong> value marks every applied song with that approver
                string and the current time.
              </li>
              <li>
                Attach scores, tabs, ChordPro files or lyric sheets for the read-only musicians view.
              </li>
              <li>
                Use <strong>Select</strong> above the library list to select multiple songs, choose
                all shown results, and delete them together.
              </li>
            </ul>
          </article>
          <article className="help-card">
            <h3>Text items</h3>
            <ul className="help-list">
              <li>
                Choose Markdown, plain text, HTML or reStructuredText, plus left or centre alignment.
              </li>
              <li>
                Use <strong>Insert page marker</strong> for an inline break or{" "}
                <strong>+ Add page box</strong> for separate pages.
              </li>
              <li>
                Use <strong>Insert split hint</strong> to place <code>[---]</code> on its own line.
                It is a preferred split point and is only used when the page is longer than the
                current lines/page limit. The hint line is removed from the output.
              </li>
              <li>Bible passages and quick text use the same page-splitting rules.</li>
            </ul>
          </article>
          <article className="help-card">
            <h3>Image display modes</h3>
            <ul className="help-list">
              <li>
                <strong>Scale to screen</strong> fits the whole image at its correct aspect ratio
                (default).
              </li>
              <li>
                <strong>1:1</strong> keeps native pixels; <strong>Crop</strong> fills and crops;
                <strong> Stretch</strong> fills and can distort.
              </li>
              <li>
                On the lower-third output images always keep their aspect ratio, sit at the bottom
                and never show a filename or title. Their maximum height and padding are set in
                <strong> Live control → Display config</strong>; defaults are 30% of the viewport and
                48px.
              </li>
              <li>
                The <strong>LIVE</strong> button on an image card appends it to the current live
                page queue and makes it active without adding it to the set list. The same applies
                to quick text and Bible passages.
              </li>
              <li>
                A folder can be converted into a <strong>multiple images</strong> item. Autoplay is
                off by default; when enabled it advances every configured delay (default 6 seconds)
                using <strong>Single</strong>, <strong>Loop</strong> or <strong>Bounce</strong>{" "}
                playback. Bounce runs forwards through every page, then backwards, and repeats.
                Without autoplay, advance the images manually.
              </li>
            </ul>
          </article>
          <article className="help-card">
            <h3>Backgrounds</h3>
            <ul className="help-list">
              <li>
                Open <strong>Menu → Backgrounds</strong> to manage image, animated image, CSS and SVG
                backgrounds and the global background colour theme.
              </li>
              <li>
                Set lists choose a default background; text and song items can override it. Tarp
                pages can choose a background for each view.
              </li>
              <li>Backgrounds are applied to full-screen, two-thirds, stage and chords outputs.</li>
            </ul>
          </article>
          <article className="help-card">
            <h3>Transition stingers</h3>
            <ul className="help-list">
              <li>
                Manage transparent SVG and image stingers from <strong>Menu → Stingers</strong>.
              </li>
              <li>
                Set a default on the set list, override it on an item, or add page-level overrides
                using the 1-based page numbers shown on stage.
              </li>
              <li>
                Stingers play on full-screen and two-thirds outputs as the old page is covered and
                the new page is revealed.
              </li>
            </ul>
          </article>
          <article className="help-card">
            <h3>{churchSuiteEnabled ? "Bible and ChurchSuite" : "Bible"}</h3>
            <ul className="help-list">
              <li>
                Choose a translation, book, chapter and verse range. Select{" "}
                <strong>&lt;More&gt;</strong> in the <strong>To</strong> field to continue into
                following chapters; <strong>To chapter</strong> and <strong>To verse</strong> set
                the end of the range. <strong>Include reference</strong> adds the citation to the
                text; <strong>Separate title/reference page</strong> puts the citation on its own
                page before the passage. The default translation is selected under{" "}
                <strong>Settings → Bible</strong>.
              </li>
              <li>
                <strong>Layout</strong> chooses <strong>Paragraph</strong> or{" "}
                <strong>Line per verse</strong> for the passage text and the set-list item.
                Paragraph imports keep the verse numbers as superscript; the transport{" "}
                <strong>Bible verses</strong> button can hide or show them on the live outputs.
              </li>
              <li>
                <strong>Add to current setlist</strong> saves the passage; <strong>Add to live
                page queue</strong> appends it to the live queue without saving. <strong>Make LIVE
                Now</strong> replaces the current live page queue with the passage and does not
                change the set list.
              </li>
              {churchSuiteEnabled && (
                <>
                  <li>
                    ChurchSuite plans can be reviewed and turned into a draft set list. Matched songs
                    link to the library. When several local songs match, compare their metadata and
                    lyrics and choose the right version before importing. A reading containing
                    multiple references joined with <strong>and</strong> becomes separate Bible
                    items. Unmatched named items become editable text placeholders. Plan object
                    types listed under{" "}
                    <strong>Settings → ChurchSuite empty items</strong> become empty items with no
                    pages, keeping their text in the notes. A time in the plan title, such as
                  <strong>The 10:30 Service</strong>, pre-fills the service time.
                  </li>
                  <li>
                    If the plan already has a set list, <strong>Review and update…</strong> highlights
                    added, changed and removed items. <strong>Sync changes</strong> updates the
                    existing set list instead of creating a duplicate, while keeping manually added
                    items. A linked set list also has <strong>Sync updates from CS</strong> at the top
                    of the Set lists editor.
                  </li>
                </>
              )}
            </ul>
          </article>
          {songSelectEnabled && (
          <article className="help-card">
            <h3>SongSelect drop folder</h3>
            <ul className="help-list">
              <li>
                Point the CCLI SongSelect downloader output folder at the path shown under{" "}
                <strong>Settings → SongSelect drop folder</strong>.
              </li>
              <li>
                New <code>.txt</code> downloads are imported automatically; the panel shows recent
                imports, updates, skips and errors.
              </li>
              <li>
                Re-downloading the same filename updates its song. Matching titles or CCLI numbers are
                skipped unless you use <strong>Force rescan</strong>.
              </li>
            </ul>
          </article>
          )}
          {mqttEnabled && (
            <article className="help-card">
              <h3>MQTT controls</h3>
              <ul className="help-list">
                <li>
                  Administrator-defined MQTT controls appear on the <strong>Live control</strong>{" "}
                  page or under <strong>Menu → MQTT controls</strong>.
                </li>
                <li>
                  Buttons publish their configured payload immediately. Dropdown controls choose an
                  argument first and then send it.
                </li>
                <li>
                  If a control reports that MQTT is not connected, check the broker settings under{" "}
                  <strong>Menu → MQTT</strong>.
                </li>
              </ul>
            </article>
          )}
        </div>
      </section>

      <section id="tools" className="panel help-section">
        <div className="panel-heading">
          <div>
            <h2>More tools</h2>
            <p className="muted">Utilities for content upkeep, hardware and special services.</p>
          </div>
        </div>
        <div className="help-grid">
          <article className="help-card">
            <h3>Tarp presentations</h3>
            <ul className="help-list">
              <li>
                <strong>Menu → Experimental → Tarp</strong> builds reusable animated pages with
                separate normal and lower-third layouts, themes, transitions and object timings.
              </li>
              <li>
                A set-list <strong>Tarp</strong> item references a presentation. Editing the
                presentation does not affect a running service until the set list is published and
                applied.
              </li>
              <li>
                Archived presentations stay available to existing set-list items and can be
                restored from <strong>Menu → Archives</strong>.
              </li>
            </ul>
          </article>

          <article className="help-card">
            <h3>USB clicker</h3>
            <ul className="help-list">
              <li>
                <strong>Menu → Experimental → Clicker</strong> captures keys from a USB presentation
                remote and maps them to page, item, blank, transpose or line-count actions.
              </li>
              <li>
                Mappings are saved per user. Use <strong>Enable clicker on this page for testing</strong>
                to verify the remote before a service; normal keyboard keys can also trigger the
                mapping while that test mode is active.
              </li>
            </ul>
          </article>

          <article className="help-card">
            <h3>External presentations</h3>
            <ul className="help-list">
              <li>
                <strong>Menu → Experimental → Presentations</strong> saves public HTTPS embed links
                for Canva, Google Slides, PowerPoint or other iframe-friendly providers.
              </li>
              <li>
                <strong>Show live</strong> displays the selected embed as a temporary presentation
                page. Click inside the frame before using the keyboard or clicker.
              </li>
              <li>
                Private SharePoint/OneDrive links often block embedding; open those in a new window
                and sign in there instead.
              </li>
            </ul>
          </article>

          <article className="help-card">
            <h3>Archives and duplicates</h3>
            <ul className="help-list">
              <li>
                <strong>Menu → Archives</strong> restores or permanently deletes archived songs, set
                lists and Tarp presentations. Archived songs still work in existing set-list
                snapshots.
              </li>
              <li>
                <strong>Menu → DeDupe</strong> groups likely duplicate songs, compares metadata and
                lyric differences, and lets you keep the preferred version before removing others.
                Use <strong>Mark as Alternative</strong> for valid variations; they are listed first
                in ALT and excluded from duplicate suggestions.
              </li>
            </ul>
          </article>

          <article className="help-card">
            <h3>Users and permissions</h3>
            <ul className="help-list">
              <li>
                The <strong>Users</strong> icon in the menu bar is available to administrators. Set
                a role plus
                per-module read and write permissions, reset passwords, and review the activity
                log. Read access hides a module from the user; write access is only available for
                modules they can read.
              </li>
              <li>
                <strong>Can approve songs</strong> is a separate permission, off by default.
                Approvers can tick <strong>Approved</strong> in the song editor and record their
                username. Administrators can always approve; the global policy is under
                <strong> Settings → Song approval</strong>.
              </li>
              <li>
                Each user can register passkeys and save personal SongSelect, Clicker and
                Presentation settings without changing another operator’s setup.
              </li>
            </ul>
          </article>
        </div>
      </section>

      <section id="reports" className="panel help-section">
        <div className="panel-heading">
          <div>
            <h2>Reports and history</h2>
            <p className="muted">
              Analyse song usage across active and archived set lists.
            </p>
          </div>
        </div>
        <div className="help-grid">
          <article className="help-card">
            <h3>Song usage</h3>
            <ul className="help-list">
              <li>
                Open <strong>Reports</strong> and choose a from/to date range. Archived set lists are
                included in the counts.
              </li>
              <li>
                The table shows uses, distinct services, archived-service counts, first/last used
                dates and the set-list dates for every song.
              </li>
              <li>
                Export the current report as CSV, ODS, PDF, DOC or ODT. Reports is a read-only
                module with its own permission.
              </li>
            </ul>
          </article>
          <article className="help-card">
            <h3>Song history and deleting</h3>
            <ul className="help-list">
              <li>
                In <strong>Songs</strong>, select a song and press
                <strong> Show setlist history</strong> to expand its dates and set lists, including
                archived lists.
              </li>
              <li>
                <strong>Delete</strong> on a song or set list opens an archive-or-delete dialog.
                <strong> Archive</strong> is highlighted as the recommended choice.
              </li>
            </ul>
          </article>
        </div>
      </section>

      <section id="outputs" className="panel help-section">
        <div className="panel-heading">
          <div>
            <h2>Display outputs and OBS</h2>
            <p className="muted">
              Add each output as a browser source at 1920×1080. Every URL needs the output token.
              Use <strong>Menu → External links</strong> to open any display view in a new tab.
            </p>
          </div>
        </div>
        <div className="help-table-wrap">
          <table className="help-table">
            <thead>
              <tr>
                <th>Output</th>
                <th>URL path</th>
                <th>Typical use</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Lower-third / main</td>
                <td>
                  <code>/display/lowerthird?token=…</code>
                </td>
                <td>Transparent lyric overlay; images use the configurable bottom area.</td>
              </tr>
              <tr>
                <td>Full screen</td>
                <td>
                  <code>/display/full?token=…</code>
                </td>
                <td>Full-frame lyrics or images for the main projector.</td>
              </tr>
              <tr>
                <td>Centered two-thirds</td>
                <td>
                  <code>/display/two-thirds?token=…</code>
                </td>
                <td>Centered lyric block with space above and below.</td>
              </tr>
              <tr>
                <td>Stage</td>
                <td>
                  <code>/display/stage?token=…</code>
                </td>
                <td>Current and following pages for the stage monitor.</td>
              </tr>
              <tr>
                <td>Chords</td>
                <td>
                  <code>/display/chords?token=…</code>
                </td>
                <td>Current and following pages with chord symbols for musicians.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="hint">
          An output can optionally <strong>Show song files</strong>. Choose a primary file type and
          a fallback type, such as Lead sheet then Chords. While a matching file is shown, that
          output displays a scrollable copy and ignores page changes; if neither file exists it uses
          its normal page view. Choosing a Stage or Chords template applies that template's layout
          and current-plus-upcoming page defaults when the output still has a built-in design.
          During Stage preview it follows the queued song when Show previews is enabled.
        </p>
        <p className="hint">
          Open <code>/display/outputs</code> on a display to choose from the enabled outputs by
          <strong>Outputs menu title</strong>. Add <code>?token=…</code> when the display listener
          requires the output token. Each output has <strong>Show in…</strong> toggles for{" "}
          <strong>Live Previews</strong>, <strong>Outputs Menu</strong> and{" "}
          <strong>Musicians Page</strong>; the menu and musicians page also require a non-empty
          output title. The standalone{" "}
          <code>/musicians</code> page also shows these outputs as <strong>Live views</strong> and
          provides a song search/dropdown for opening a song without choosing a set list.
        </p>
        <p className="hint">
          These are the seeded defaults. Create, remove or customise outputs from the{" "}
          <strong>Outputs</strong> page, opened from the display icon in the menu bar; each output
          uses <code>/display/&lt;id&gt;</code> and can
          define its own fade, background, layout, panel, text and page visibility. Outputs that
          preview upcoming pages hide their scrollbars by default; enable{" "}
          <strong>Show scrollbar</strong> under <strong>Content</strong> when needed. Add aliases per
          output on the <strong>Outputs</strong> page; new installations no longer seed the old
          <code>/display/main</code>, <code>/display/twothirds</code> or{" "}
          <code>/display/fullscreen</code> aliases, though existing installations keep any saved
          aliases. Displays receive a full snapshot on reconnect, so refreshing OBS does not lose
          the current screen. Add a
          clock overlay to any output on the <strong>Outputs</strong> page; choose analogue (no
          numbers), digital 24-hour or digital 12-hour, and the overlay remains visible while
          content is blank or changing. Ask your administrator for the production token; never
          publish it publicly.
        </p>
        <p className="hint">
          A separate read-only server, normally on port <code>8081</code>, serves the complete
          <code> /display/*</code> tree with no login or API. A forward proxy can expose only that
          path and port to a wider audience. Image files are served from
          <code> /display/images/file</code>, fonts from <code>/display/fonts</code> and display
          assets from <code>/display/assets</code>.
        </p>
      </section>

      <section id="shortcuts" className="panel help-section">
        <div className="panel-heading">
          <div>
            <h2>Keyboard shortcuts</h2>
            <p className="muted">
              Shortcuts work from the control window, except while typing in an input, textarea or
              select.
            </p>
          </div>
          <button
            className="button ghost"
            onClick={onOpenSettings}
            title="Open Settings to change keyboard shortcuts"
          >
            Change shortcuts
          </button>
        </div>
        <div className="help-shortcuts">
          {SHORTCUT_LABELS.map(({ action, label, hint }) => (
            <div key={action} className="help-shortcut">
              <div>
                <strong>{label}</strong>
                <span className="muted">{hint}</span>
              </div>
              <kbd>{formatShortcut(shortcuts[action])}</kbd>
            </div>
          ))}
        </div>
        <p className="hint">
          Number keys <code>1</code>–<code>9</code> jump to the first page labelled Verse 1–9 (or
          v1–v9). <code>C</code> jumps to the first Chorus/c page. Page navigation can stop at the
          end of an item or continue into the previous/next item; change that behaviour in{" "}
          <em>Settings → Live navigation</em>.
        </p>
      </section>

      <section id="troubleshooting" className="panel help-section">
        <div className="panel-heading">
          <div>
            <h2>Troubleshooting</h2>
            <p className="muted">The quickest checks for the most common service-day issues.</p>
          </div>
        </div>
        <div className="help-details-list">
          <details className="help-details">
            <summary>An output is black, transparent or not updating</summary>
            <ul className="help-list">
              <li>Confirm a live session is running and that the output has not been blanked.</li>
              <li>Show a page in Transport; new sessions start blank by design.</li>
              <li>
                Check the URL token matches <code>SM_OUTPUT_TOKEN</code> on the server.
              </li>
              <li>Refresh the browser source once; it reconnects and receives the current snapshot.</li>
            </ul>
          </details>
          <details className="help-details">
            <summary>My set-list changes are not on the live screen</summary>
            <ul className="help-list">
              <li>
                A live session uses a snapshot. Publish the set list, then choose <strong>Send to
                live session</strong> or <strong>Add to live</strong>.
              </li>
              <li>Check that the live session is using the same set list shown in the editor.</li>
            </ul>
          </details>
          <details className="help-details">
            <summary>An image is cropped, stretched or the wrong size</summary>
            <ul className="help-list">
              <li>Edit the image item and choose the intended image display mode.</li>
              <li>
                On the lower-third output, images are limited to the configured maximum height and
                padding under <strong>Live control → Display config</strong>. Use the full-screen
                output for a larger image.
              </li>
            </ul>
          </details>
          <details className="help-details">
            <summary>Git export fails with a permission error</summary>
            <ul className="help-list">
              <li>
                The remote token or SSH key needs write access to that repository, not just read
                access.
              </li>
              <li>
                Songs can succeed while set lists fail if they use different repositories and
                credentials.
              </li>
            </ul>
          </details>
          {churchSuiteEnabled && (
            <details className="help-details">
              <summary>A ChurchSuite song did not match</summary>
              <ul className="help-list">
                <li>Matching uses CCLI and song title against the local library.</li>
                <li>
                  Unmatched songs and named service items become text placeholders so nothing is
                  lost; convert them to songs or edit the draft afterwards.
                </li>
              </ul>
            </details>
          )}
        </div>
      </section>
    </div>
  );
}
