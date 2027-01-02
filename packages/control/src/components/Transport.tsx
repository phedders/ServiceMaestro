import { useEffect, useRef, useState } from "react";
import type { LiveState } from "@sm/shared";
import { ObsTransportControls } from "./ObsControls";
import { VerseOrderEditor } from "./VerseOrderEditor";

const PLAYBACK_MODES = [
  { value: "single", label: "Single" },
  { value: "loop", label: "Loop" },
  { value: "bounce", label: "Bounce" },
] as const;

export function Transport({
  live,
  onCommand,
  compact = false,
  notify = () => undefined,
  showObsControls = true,
}: {
  live: LiveState;
  onCommand: (payload: Record<string, unknown>) => void;
  compact?: boolean;
  notify?: (text: string, kind?: "info" | "error") => void;
  showObsControls?: boolean;
}) {
  const active = live.status !== "idle";
  const autoplay = live.autoplay;
  const queuedSelection =
    live.queuedItemIndex != null && live.queuedItemIndex !== live.itemIndex;
  const previewAvailable =
    active &&
    queuedSelection &&
    Boolean(live.queuedPages?.length);
  const previewHighlighted = previewAvailable && !live.stagePreview;
  const currentPage = live.pages[live.pageIndex];
  const videoPage =
    !queuedSelection && !live.blank && currentPage?.itemKind === "video"
      ? currentPage
      : null;
  const videoPath = videoPage?.source ?? null;
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoPosition, setVideoPosition] = useState(0);
  const [draggingVideo, setDraggingVideo] = useState(false);
  const videoSeekGuard = useRef(0);
  const metadataVideo = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setVideoPosition(0);
    setVideoDuration(0);
    if (!videoPath) return;
    const video = document.createElement("video");
    metadataVideo.current = video;
    video.preload = "metadata";
    video.muted = true;
    const loaded = () => setVideoDuration(Number.isFinite(video.duration) ? video.duration : 0);
    video.addEventListener("loadedmetadata", loaded, { once: true });
    video.src = `/display/videos/file?path=${encodeURIComponent(videoPath)}`;
    return () => {
      video.removeEventListener("loadedmetadata", loaded);
      video.removeAttribute("src");
      video.load();
      metadataVideo.current = null;
    };
  }, [videoPath]);

  useEffect(() => {
    const playback = live.videoPlayback;
    if (!videoPath || draggingVideo || !playback || playback.path !== videoPath) return;
    if (Date.now() < videoSeekGuard.current) return;
    if (playback.duration > 0) setVideoDuration(playback.duration);
    setVideoPosition(
      Math.max(0, Math.min(playback.currentTime, playback.duration || playback.currentTime)),
    );
  }, [live.videoPlayback, videoPath, draggingVideo]);

  const seekVideo = () => {
    if (!videoPage || videoDuration <= 0) return;
    videoSeekGuard.current = Date.now() + 1200;
    onCommand({
      type: "videoSeek",
      seconds: Math.max(0, Math.min(videoPosition, Math.max(0, videoDuration - 0.05))),
    });
  };

  const timeLabel = (seconds: number) => {
    const total = Math.max(0, Math.round(seconds));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  };
  const backingClipLabel =
    live.backingTrack &&
    (live.backingTrack.startSeconds != null || live.backingTrack.endSeconds != null)
      ? `Clip ${timeLabel(live.backingTrack.startSeconds ?? 0)}–${
          live.backingTrack.endSeconds != null
            ? timeLabel(live.backingTrack.endSeconds)
            : "end"
        }`
      : "";
  const queuedBackingTrack = live.queuedBackingTrack ?? null;
  const queuedBackingClipLabel =
    queuedBackingTrack &&
    (queuedBackingTrack.startSeconds != null || queuedBackingTrack.endSeconds != null)
      ? `Clip ${timeLabel(queuedBackingTrack.startSeconds ?? 0)}–${
          queuedBackingTrack.endSeconds != null
            ? timeLabel(queuedBackingTrack.endSeconds)
            : "end"
        }`
      : "";
  const queuedItemTitle =
    live.queuedItemIndex != null ? live.items[live.queuedItemIndex]?.title ?? "" : "";
  const backingPlayback =
    live.backingTrack &&
    live.backingPlayback &&
    live.backingPlayback.path === live.backingTrack.path
      ? live.backingPlayback
      : null;
  const backingClipStart = Math.max(0, live.backingTrack?.startSeconds ?? 0);
  const backingDuration = backingPlayback?.duration ?? 0;
  const backingEnd =
    live.backingTrack?.endSeconds != null &&
    live.backingTrack.endSeconds > backingClipStart
      ? live.backingTrack.endSeconds
      : backingDuration > 0
        ? backingDuration
        : null;
  const backingElapsed = backingPlayback
    ? Math.max(0, backingPlayback.currentTime - backingClipStart)
    : 0;
  const backingTotal =
    backingEnd != null ? Math.max(0, backingEnd - backingClipStart) : 0;
  const backingTimeLabel =
    backingPlayback && (backingTotal > 0 || backingElapsed > 0)
      ? backingTotal > 0
        ? `${timeLabel(Math.min(backingElapsed, backingTotal))} / ${timeLabel(backingTotal)}`
        : timeLabel(backingElapsed)
      : "";

  const rClickerTarget = live.rClickerTarget ?? "sm";
  const rClickerToObs = live.obsForward || rClickerTarget === "obs";
  const shownMaxLines =
    queuedSelection && live.queuedMaxLines != null ? live.queuedMaxLines : live.maxLines;
  const queuedKind =
    live.queuedItemIndex != null ? live.items[live.queuedItemIndex]?.kind : null;
  const showVerseOrder =
    active &&
    (queuedSelection
      ? queuedKind === "song" || queuedKind === "text"
      : live.mode === "song" || live.mode === "text");
  const verseOrder = queuedSelection
    ? live.queuedVerseOrder ?? live.verseOrder ?? null
    : live.verseOrder ?? null;
  const verseOrderSource = queuedSelection
    ? live.queuedVerseOrderSource ?? "none"
    : live.verseOrderSource ?? "none";
  const verseOrderPageNames = queuedSelection
    ? live.queuedPageNames ?? []
    : live.pageNames ?? [];
  const verseOrderSaved = queuedSelection
    ? live.queuedSavedVerseOrders ?? []
    : live.savedVerseOrders ?? [];
  return (
    <div className={`transport ${compact ? "compact" : ""}`}>
      <div className="transport-row">
        <button
          className="button"
          disabled={!active}
          onClick={() => onCommand({ type: "page", delta: -1 })}
          title="Go back one page, or to the previous item when continue-at-boundary is enabled"
        >
          ← Prev
        </button>
        <button
          className="button primary"
          disabled={!active}
          onClick={() => onCommand({ type: "page", delta: 1 })}
          title="Advance one page, or to the next item when continue-at-boundary is enabled"
        >
          Next →
        </button>
        <button
          className={`button ${live.halfPageMode ? "primary" : "ghost"}`}
          disabled={!active}
          onClick={() => onCommand({ type: "nextHalf" })}
          title="Scroll up by half a page and reveal the top half of the next page"
        >
          Next ½
        </button>
        <button
          type="button"
          className={`button ${
            previewHighlighted ? "primary stage-preview-ready" : "ghost"
          } ${previewAvailable || live.stagePreview ? "stage-preview-yellow" : ""}`.trim()}
          disabled={!previewAvailable}
          aria-pressed={live.stagePreview}
          onClick={() => onCommand({ type: "stagePreview" })}
          title={
            live.stagePreview
              ? "Hide the queued item preview"
              : previewAvailable
                ? "Show the queued item on outputs with Show previews enabled, starting at page 1"
                : "Select an item in the Pages panel to enable stage preview"
          }
        >
          Stage preview
        </button>
        <button
          className={`button ${live.blank ? "danger" : "ghost"}`}
          disabled={!active}
          onClick={() => onCommand({ type: "blank", value: !live.blank })}
          title={live.blank ? "Show the current live page" : "Blank the live outputs"}
        >
          {live.blank ? "Show" : "Blank"}
        </button>
        <button
          type="button"
          className={`button obs-forward ${live.obsForward ? "obs-forward-active" : "ghost"}`}
          disabled={!active}
          aria-pressed={live.obsForward}
          onClick={() => onCommand({ type: "obsForward", value: !live.obsForward })}
          title={
            live.obsForward
              ? "Page Previous/Next are being forwarded to OBS. Click to return to the live queue."
              : "Forward Page Previous/Next to the OBS Browser HID source instead of the live queue"
          }
        >
          Forward to OBS-Browser
        </button>
        <div
          className="transport-segment"
          role="group"
          aria-label="Remote clicker destination"
          title={
            live.obsForward
              ? "Remote clicker endpoints follow Forward to OBS-Browser while it is enabled"
              : "Remote clicker endpoints: SM moves the live queue, OBS sends the configured OBS Page Previous/Next key (default Left/Right)"
          }
        >
          <span className="transport-segment-label">R-Clicker 2</span>
          <div className="segmented-buttons">
            <button
              type="button"
              className={`button small ${rClickerToObs ? "" : "active"}`}
              disabled={!active || live.obsForward}
              aria-pressed={!rClickerToObs}
              onClick={() => onCommand({ type: "rClickerTarget", value: "sm" })}
              title={
                live.obsForward
                  ? "Disabled while Forward to OBS-Browser is enabled"
                  : "Map r-prev/r-next to Service Maestro previous/next"
              }
            >
              SM
            </button>
            <button
              type="button"
              className={`button small ${rClickerToObs ? "active" : ""}`}
              disabled={!active || live.obsForward}
              aria-pressed={rClickerToObs}
              onClick={() => onCommand({ type: "rClickerTarget", value: "obs" })}
              title={
                live.obsForward
                  ? "Forward to OBS-Browser is routing r-prev/r-next to OBS"
                  : "Map r-prev/r-next to the OBS Browser HID Left/Right keys"
              }
            >
              OBS
            </button>
          </div>
        </div>
      </div>
      {active && live.backingTrack && (
        <div className="transport-row backing-track-row">
          <div className="backing-track-summary">
            <strong>Backing track</strong>
            <span className="muted">
              {live.backingTrack.mediaType === "audio"
                ? "Audio"
                : live.backingTrack.videoMode === "fullscreen"
                  ? "Video · fullscreen"
                  : "Video · boxed above text"}{" "}
              · {live.backingTrack.playing ? "Playing" : "Stopped"}
              {backingPlayback?.blocked ? " · Audio blocked" : ""}
              {backingClipLabel ? ` · ${backingClipLabel}` : ""}
            </span>
            {backingPlayback?.blocked && (
              <span className="muted backing-track-blocked">
                Click the output display once to allow audio playback.
              </span>
            )}
          </div>
          <button
            type="button"
            className={`button ${live.backingTrack.playing ? "danger" : "primary"}`}
            onClick={() =>
              onCommand({
                type: "backingTrack",
                playing: !live.backingTrack?.playing,
              })
            }
            title={
              live.backingTrack.playing
                ? "Stop the backing track and reset it to the start"
                : "Start the backing track for this song"
            }
          >
            <span>
              {live.backingTrack.playing ? "Stop backing track" : "Start backing track"}
            </span>
            {backingTimeLabel && (
              <span
                className="backing-track-time"
                title="Backing track elapsed / total time"
              >
                {backingTimeLabel}
              </span>
            )}
          </button>
        </div>
      )}
      {active && queuedSelection && queuedBackingTrack && (
        <div className="transport-row backing-track-row queued-backing-track-row">
          <div className="backing-track-summary">
            <strong>
              Backing track{queuedItemTitle ? ` · ${queuedItemTitle}` : ""}
            </strong>
            <span className="muted">
              {queuedBackingTrack.mediaType === "audio"
                ? "Audio"
                : queuedBackingTrack.videoMode === "fullscreen"
                  ? "Video · fullscreen"
                  : "Video · boxed above text"}{" "}
              · Stopped
              {queuedBackingClipLabel ? ` · ${queuedBackingClipLabel}` : ""}
            </span>
          </div>
          <button
            type="button"
            className="button primary"
            onClick={() =>
              onCommand({
                type: "backingTrack",
                playing: true,
                itemIndex: live.queuedItemIndex,
              })
            }
            title="Take this item live and start its backing track"
          >
            Start backing track
          </button>
        </div>
      )}
      {videoPage && (
        <div className="transport-row video-seek-row">
          <label className="video-seek">
            <span>
              Video position · {timeLabel(videoPosition)} /{" "}
              {videoDuration > 0 ? timeLabel(videoDuration) : "loading…"}
            </span>
            <input
              type="range"
              min={0}
              max={videoDuration > 0 ? Math.max(1, videoDuration - 0.05) : 1}
              step={0.1}
              value={Math.min(videoPosition, videoDuration > 0 ? videoDuration : 1)}
              disabled={videoDuration <= 0}
              onChange={(event) => setVideoPosition(Number(event.target.value))}
              onPointerDown={() => setDraggingVideo(true)}
              onPointerUp={() => {
                setDraggingVideo(false);
                seekVideo();
              }}
              onTouchEnd={() => {
                setDraggingVideo(false);
                seekVideo();
              }}
              onKeyUp={() => {
                setDraggingVideo(false);
                seekVideo();
              }}
              title="Jump to this position in the playing video"
            />
          </label>
        </div>
      )}
      {showObsControls && (
        <ObsTransportControls notify={notify} disabled={!active} />
      )}
      <div className="transport-row">
        <div className="stepper">
          <span>Transpose</span>
          <button
            className="button ghost small"
            disabled={!active}
            onClick={() => onCommand({ type: "transpose", delta: -1 })}
            title="Transpose down one semitone"
          >
            −
          </button>
          <strong>{live.transpose > 0 ? `+${live.transpose}` : live.transpose}</strong>
          <button
            className="button ghost small"
            disabled={!active}
            onClick={() => onCommand({ type: "transpose", delta: 1 })}
            title="Transpose up one semitone"
          >
            +
          </button>
        </div>
        <div className="stepper">
          <span>Lines / page</span>
          <button
            className="button ghost small"
            disabled={!active}
            onClick={() => onCommand({ type: "maxLines", value: Math.max(1, shownMaxLines - 1) })}
            title="Reduce the maximum lines per page"
          >
            −
          </button>
          <strong title={queuedSelection ? "Selected queued item" : undefined}>
            {shownMaxLines}
          </strong>
          <button
            className="button ghost small"
            disabled={!active}
            onClick={() => onCommand({ type: "maxLines", value: Math.min(30, shownMaxLines + 1) })}
            title="Increase the maximum lines per page"
          >
            +
          </button>
        </div>
        <div className="stepper">
          <span>Transition</span>
          <button
            type="button"
            className={`button small ${live.transition === "fade" ? "primary" : "ghost"}`}
            disabled={!active}
            onClick={() => onCommand({ type: "transition", value: "fade" })}
            title="Fade the fullscreen output on page changes"
          >
            Fade
          </button>
          <button
            type="button"
            className={`button small ${live.transition === "scroll" ? "primary" : "ghost"}`}
            disabled={!active}
            onClick={() => onCommand({ type: "transition", value: "scroll" })}
            title="Scroll the fullscreen output on page changes"
          >
            Scroll
          </button>
        </div>
        <div className="stepper">
          <span>Bible verses</span>
          <button
            type="button"
            className={`button small ${live.bibleVerseNumbers ? "ghost" : "primary"}`}
            disabled={!active}
            onClick={() =>
              onCommand({ type: "bibleVerseNumbers", value: !live.bibleVerseNumbers })
            }
            title={
              live.bibleVerseNumbers
                ? "Hide the Bible verse numbers on the live outputs"
                : "Show the Bible verse numbers on the live outputs"
            }
          >
            {live.bibleVerseNumbers ? "Hide" : "Show"}
          </button>
        </div>
      </div>
      {showVerseOrder && (
        <div className="transport-verse-order">
          <VerseOrderEditor
            compact
            showTextInput={false}
            value={verseOrder}
            pageNames={verseOrderPageNames}
            source={verseOrderSource}
            savedOrders={verseOrderSaved}
            onUseSavedOrder={(order) =>
              onCommand({ type: "verseOrder", value: order })
            }
            onUseDefault={() => onCommand({ type: "verseOrder", value: null })}
            defaultActive={verseOrderSource !== "setlist"}
            label={`Verse order — ${queuedSelection ? "selected item" : "current item"}`}
            onChange={(value) => onCommand({ type: "verseOrder", value })}
            disabled={!active}
            hint={
              queuedSelection
                ? "Applies to the selected queued set-list item."
                : "Applies to the current live set-list item."
            }
          />
        </div>
      )}
      {active && autoplay && (
        <div className="transport-autoplay">
          <div className="transport-autoplay-heading">
            <strong>
              {autoplay.itemKind === "tarp" ? "Tarp playback" : "Image list playback"}
            </strong>
            <span className={`badge ${autoplay.overridden ? "rehearsal" : ""}`}>
              {autoplay.overridden ? "Temporary override" : "Set-list settings"}
            </span>
          </div>
          <div className="transport-row">
            <button
              type="button"
              className={`button small ${autoplay.autoplay ? "primary" : "ghost"}`}
              onClick={() =>
                onCommand({ type: "autoplay", autoplay: !autoplay.autoplay })
              }
              title={
                autoplay.autoplay
                  ? "Temporarily stop automatic page changes"
                  : "Temporarily start automatic page changes"
              }
            >
              {autoplay.autoplay ? "Autoplay on" : "Autoplay off"}
            </button>
            <label className="transport-select">
              <span>Mode</span>
              <select
                value={autoplay.mode}
                onChange={(event) =>
                  onCommand({ type: "autoplay", mode: event.target.value })
                }
                title="Temporarily override the loop mode for this live item"
              >
                {PLAYBACK_MODES.map((mode) => (
                  <option key={mode.value} value={mode.value}>
                    {mode.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="stepper">
              <span>Delay</span>
              <button
                type="button"
                className="button ghost small"
                onClick={() =>
                  onCommand({
                    type: "autoplay",
                    delaySeconds: Math.max(1, autoplay.delaySeconds - 1),
                  })
                }
                title="Reduce the temporary playback delay"
              >
                −
              </button>
              <strong>{autoplay.delaySeconds}s</strong>
              <button
                type="button"
                className="button ghost small"
                onClick={() =>
                  onCommand({
                    type: "autoplay",
                    delaySeconds: Math.min(300, autoplay.delaySeconds + 1),
                  })
                }
                title="Increase the temporary playback delay"
              >
                +
              </button>
            </div>
            {autoplay.overridden && (
              <button
                type="button"
                className="button ghost small"
                onClick={() => onCommand({ type: "autoplay", reset: true })}
                title="Restore the playback settings saved in the set list"
              >
                Reset
              </button>
            )}
          </div>
          <p className="hint transport-autoplay-hint">
            Temporary changes apply to this live session only and do not alter the set list.
          </p>
        </div>
      )}
      {(compact && active) || !active ? (
        <div className="transport-meta">
          {active ? (
            <span>
              page {live.pageCount ? live.pageIndex + 1 : 0} / {live.pageCount}
              {live.halfPageMode ? " · ½" : ""}
            </span>
          ) : (
            <span>Start a session to control the output.</span>
          )}
        </div>
      ) : null}
    </div>
  );
}
