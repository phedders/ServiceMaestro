import { useEffect, useMemo, useRef, useState } from "react";
import {
  isAudioMediaPath,
  normalizeSearchText,
  type VideoAsset,
  type VideoConversionJob,
  type LiveState,
  type SetlistSummary,
  type YtDlpStatus,
} from "@sm/shared";
import { api, ApiError } from "../api";
import { usePageAccess } from "../page-access";
import { compactDate, compactDateTime, pickCurrentSetlist } from "../service-date";
import { useSessionState } from "../session-state";

interface FolderNode {
  name: string;
  path: string;
  children: FolderNode[];
  count: number;
}

function buildTree(videos: VideoAsset[]): FolderNode {
  const root: FolderNode = { name: "All media", path: "", children: [], count: videos.length };
  const index = new Map<string, FolderNode>([["", root]]);
  for (const video of videos) {
    const parts = video.folder ? video.folder.split("/") : [];
    let parent = root;
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      let node = index.get(current);
      if (!node) {
        node = { name: part, path: current, children: [], count: 0 };
        index.set(current, node);
        parent.children.push(node);
      }
      node.count += 1;
      parent = node;
    }
  }
  const sort = (node: FolderNode) => {
    node.children.sort((a, b) => a.name.localeCompare(b.name));
    node.children.forEach(sort);
  };
  sort(root);
  return root;
}

function FolderBranch({
  node,
  depth,
  selected,
  onSelect,
}: {
  node: FolderNode;
  depth: number;
  selected: string;
  onSelect: (path: string) => void;
}) {
  return (
    <>
      <button
        data-key-list-item
        className={`image-folder ${node.path === selected ? "current" : ""}`}
        style={{ paddingLeft: `${12 + depth * 16}px` }}
        onClick={() => onSelect(node.path)}
        title={node.path ? `Show media in “${node.name}”` : "Show all media"}
      >
        <span className="image-folder-icon">{node.path ? "▸" : "▣"}</span>
        <span>{node.name}</span>
        <span className="muted">{node.count}</span>
      </button>
      {node.children.map((child) => (
        <FolderBranch
          key={child.path}
          node={child}
          depth={depth + 1}
          selected={selected}
          onSelect={onSelect}
        />
      ))}
    </>
  );
}

function fileNameFromPath(value: string): string {
  return value.split("/").pop() || value;
}

function folderFromPath(value: string): string {
  const index = value.lastIndexOf("/");
  return index < 0 ? "" : value.slice(0, index);
}

export default function VideosPage({
  live,
  notify,
  onQuickVideo,
}: {
  live: LiveState;
  notify: (text: string, kind?: "info" | "error") => void;
  onQuickVideo: (path: string, title?: string) => Promise<void>;
}) {
  const { canWrite, canWriteBackgrounds } = usePageAccess();
  const [videos, setVideos] = useState<VideoAsset[]>([]);
  const [setlists, setSetlists] = useState<SetlistSummary[]>([]);
  const [targetSetlist, setTargetSetlist] = useState("");
  const [addingPath, setAddingPath] = useState("");
  const [backgroundPath, setBackgroundPath] = useState("");
  const [livePath, setLivePath] = useState("");
  const [conversions, setConversions] = useState<VideoConversionJob[]>([]);
  const handledConversions = useRef(new Set<string>());
  const [search, setSearch] = useSessionState("videos:search", "");
  const [folder, setFolder] = useSessionState("videos:folder", "");
  const [uploadFolder, setUploadFolder] = useState("uploads");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [ytDlp, setYtDlp] = useState<YtDlpStatus | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [youtubeAudioOnly, setYoutubeAudioOnly] = useState(false);
  const [youtubeDownloading, setYoutubeDownloading] = useState(false);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const result = await api.videos();
      setVideos(result.videos);
      setYtDlp(result.ytDlp ?? { available: false, version: null });
      setConversions((current) => {
        const active = result.conversions ?? [];
        const activeIds = new Set(active.map((job) => job.id));
        const localErrors = current.filter(
          (job) => job.status === "error" && !activeIds.has(job.id),
        );
        return [...active, ...localErrors];
      });
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not load media", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    api
      .setlists()
      .then((result) => {
        setSetlists(result.setlists);
        const preferred =
          (live.setlistId && result.setlists.find((setlist) => setlist.id === live.setlistId)?.id) ||
          pickCurrentSetlist(result.setlists)?.id ||
          "";
        setTargetSetlist(preferred);
      })
      .catch(() => undefined);
  }, []);

  const tree = useMemo(() => buildTree(videos), [videos]);
  const query = normalizeSearchText(search);
  const visible = videos.filter((video) => {
    if (query) {
      return normalizeSearchText(`${video.name} ${video.folder}`).includes(query);
    }
    return folder === "" || video.folder === folder || video.folder.startsWith(`${folder}/`);
  });
  const visibleConversions = conversions.filter((job) => {
    if (job.status === "done") return false;
    const jobFolder = folderFromPath(job.outputPath);
    if (query) {
      return normalizeSearchText(
        `${fileNameFromPath(job.outputPath)} ${jobFolder} ${job.path}`,
      ).includes(query);
    }
    return (
      folder === "" ||
      jobFolder === folder ||
      jobFolder.startsWith(`${folder}/`)
    );
  });
  const activeJobFor = (path: string) =>
    conversions.find(
      (job) =>
        job.path === path && (job.status === "queued" || job.status === "running"),
    );

  const activeConversionKey = conversions
    .filter((job) => job.status === "queued" || job.status === "running")
    .map((job) => `${job.id}:${job.status}`)
    .join(",");

  useEffect(() => {
    if (!activeConversionKey) return;
    let cancelled = false;
    async function poll() {
      const activeJobs = conversions.filter(
        (job) => job.status === "queued" || job.status === "running",
      );
      for (const job of activeJobs) {
        try {
          const result = await api.videoConversion(job.id);
          if (cancelled) return;
          const next = result.job;
          setConversions((current) =>
            current.map((entry) => (entry.id === next.id ? next : entry)),
          );
          if (next.status === "done" || next.status === "error") {
            if (handledConversions.current.has(next.id)) continue;
            handledConversions.current.add(next.id);
            if (next.status === "done") {
              notify(
                `Converted “${fileNameFromPath(next.path)}” to “${fileNameFromPath(next.outputPath)}”`,
              );
              await load();
              setConversions((current) =>
                current.filter((entry) => entry.id !== next.id),
              );
            } else {
              notify(next.error ?? "Video conversion failed", "error");
            }
          }
        } catch (error) {
          if (cancelled) return;
          const message =
            error instanceof ApiError ? error.message : "Could not check conversion progress";
          if (!handledConversions.current.has(job.id)) {
            handledConversions.current.add(job.id);
            notify(message, "error");
          }
          setConversions((current) =>
            current.map((entry) =>
              entry.id === job.id &&
              (entry.status === "queued" || entry.status === "running")
                ? { ...entry, status: "error", error: message }
                : entry,
            ),
          );
        }
      }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeConversionKey]);

  async function upload() {
    if (!file || !canWrite) return;
    setUploading(true);
    try {
      const result = await api.uploadVideo(file, uploadFolder);
      setFile(null);
      await load();
      notify(`Uploaded ${result.video.name}`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not upload media", "error");
    } finally {
      setUploading(false);
    }
  }

  async function pullYouTube() {
    const url = youtubeUrl.trim();
    if (!url || !canWrite) return;
    setYoutubeDownloading(true);
    try {
      const result = await api.youtubeVideo(url, uploadFolder, {
        extractAudio: youtubeAudioOnly,
      });
      setYoutubeUrl("");
      await load();
      notify(`Imported “${result.video.name}” from YouTube`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not pull from YouTube",
        "error",
      );
    } finally {
      setYoutubeDownloading(false);
    }
  }

  async function remove(video: VideoAsset) {
    if (!canWrite || !confirm(`Delete “${video.name}”?`)) return;
    try {
      await api.deleteVideo(video.path);
      await load();
      notify("Video deleted");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not delete video", "error");
    }
  }

  async function addBackground(video: VideoAsset) {
    if (!canWriteBackgrounds || backgroundPath) return;
    if (video.playable === false) {
      notify("Convert this video to MP4/H.264 before using it as a background", "error");
      return;
    }
    setBackgroundPath(video.path);
    try {
      await api.createBackground({
        name: video.name,
        kind: "video",
        imagePath: video.path,
        useGlobalColors: false,
        colors: {
          background: "#07111f",
          primary: "#4cc2ff",
          secondary: "#a78bfa",
          accent: "#fb7185",
        },
      });
      notify(`Background “${video.name}” added`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not add background", "error");
    } finally {
      setBackgroundPath("");
    }
  }

  async function convertVideo(video: VideoAsset) {
    if (!canWrite || activeJobFor(video.path)) return;
    try {
      const result = await api.startVideoConversion(video.path);
      setConversions((current) => [
        ...current.filter((job) => job.id !== result.job.id),
        result.job,
      ]);
      notify(`Converting “${video.name}” in the background`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not start conversion", "error");
    }
  }

  async function showLive(video: VideoAsset) {
    if (!canWrite || live.status === "idle") return;
    if (video.playable === false) {
      notify("Convert this video to MP4/H.264 before showing it", "error");
      return;
    }
    setLivePath(video.path);
    try {
      await onQuickVideo(video.path, video.name);
    } finally {
      setLivePath("");
    }
  }

  async function addToSetlist(video: VideoAsset) {
    if (!canWrite || !targetSetlist) return;
    if (video.playable === false) {
      notify("Convert this video to MP4/H.264 before adding it", "error");
      return;
    }
    setAddingPath(video.path);
    try {
      await api.addItem(targetSetlist, {
        kind: "video",
        title: video.name,
        content: video.path,
      });
      const target = setlists.find((setlist) => setlist.id === targetSetlist);
      notify(
        target
          ? `Added “${video.name}” to “${target.name}”`
          : "Video added to the current set list",
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not add video to set list", "error");
    } finally {
      setAddingPath("");
    }
  }

  return (
    <div className="images-page">
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Audio &amp; video media</h2>
            <p className="muted">
              Browse folders under <code>library/videos</code>, search globally or upload videos
              and audio tracks for backing playback.
            </p>
          </div>
          <div className="button-row">
            <span className="muted">{videos.length} media items</span>
            <button
              className="button ghost small"
              onClick={() => void load()}
              disabled={loading}
              title="Rescan the media library folder"
            >
              {loading ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>
        <div className="image-toolbar">
          <input
            className="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search all media and folders…"
          />
          <label>
            Upload to folder
            <input
              value={uploadFolder}
              onChange={(event) => setUploadFolder(event.target.value)}
              placeholder="e.g. backgrounds"
              disabled={!canWrite}
            />
          </label>
          <input
            type="file"
            accept="video/mp4,video/x-m4v,video/webm,video/ogg,video/quicktime,audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/ogg,audio/flac,audio/opus"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            disabled={!canWrite}
            title="Choose an audio or video file to upload"
          />
          <button
            className="button primary"
            onClick={upload}
            disabled={!canWrite || !file || uploading}
            title={
              !canWrite
                ? "Read-only access to media"
                : file
                  ? `Upload “${file.name}” to the chosen folder`
                  : "Choose a file before uploading"
            }
          >
            {uploading ? "Uploading…" : "Upload media"}
          </button>
        </div>
        {ytDlp?.available && (
          <div className="youtube-import-row">
            <label className="grow">
              Pull from YouTube
              <input
                value={youtubeUrl}
                onChange={(event) => setYoutubeUrl(event.target.value)}
                placeholder="https://www.youtube.com/watch?v=…"
                disabled={!canWrite || youtubeDownloading}
              />
            </label>
            <label
              className="checkbox"
              title="Use yt-dlp to save only the audio track as an audio media file"
            >
              <input
                type="checkbox"
                checked={youtubeAudioOnly}
                onChange={(event) => setYoutubeAudioOnly(event.target.checked)}
                disabled={!canWrite || youtubeDownloading}
              />
              Audio only
            </label>
            <button
              type="button"
              className="button primary"
              onClick={() => void pullYouTube()}
              disabled={!canWrite || !youtubeUrl.trim() || youtubeDownloading}
              title={
                canWrite
                  ? "Download media from YouTube into the selected folder using yt-dlp"
                  : "Read-only access to media"
              }
            >
              {youtubeDownloading ? "Pulling…" : "Pull from YouTube"}
            </button>
          </div>
        )}
        <p className="hint">
          {ytDlp?.available
            ? "yt-dlp is available for YouTube imports. "
            : ""}
          Search ignores the selected folder. MP4, M4V, WebM, OGV, MOV, MP3, M4A, AAC, WAV, OGG,
          FLAC and OPUS play directly;
          MPEG, WMV, AVI and transport-stream files are listed for management and can be
          converted to MP4/H.264 in the background with their own placeholder card. Large files
          can also be synced directly into the folder.
        </p>
        <div className="image-setlist-target">
          <label>
            Add videos to set list
            <select
              value={targetSetlist}
              onChange={(event) => setTargetSetlist(event.target.value)}
              disabled={!canWrite}
            >
              {!setlists.length && <option value="">No set lists yet</option>}
              {setlists.map((setlist) => (
                <option key={setlist.id} value={setlist.id}>
                  {setlist.name} — {compactDate(setlist.serviceDate)}
                  {setlist.serviceTime ? ` ${setlist.serviceTime}` : ""}
                </option>
              ))}
            </select>
          </label>
          <span className="hint">Use “+ setlist” on any video to add it to this set list.</span>
        </div>
      </section>

      <div className="images-layout">
        <aside className="panel image-tree" data-key-list>
          <div className="panel-heading">
            <h3>Folders</h3>
          </div>
          <FolderBranch node={tree} depth={0} selected={folder} onSelect={setFolder} />
        </aside>

        <section className="panel image-results">
          <div className="panel-heading">
            <h3>{query ? `Search: “${search}”` : folder || "All media"}</h3>
            <span className="muted">{visible.length + visibleConversions.length}</span>
          </div>
          {loading ? (
            <p className="muted">Loading media…</p>
          ) : visible.length || visibleConversions.length ? (
            <div className="image-grid">
              {visibleConversions.map((job) => {
                const failed = job.status === "error";
                const outputName = fileNameFromPath(job.outputPath);
                const outputFolder = folderFromPath(job.outputPath);
                const progress = Math.max(0, Math.min(100, Math.round(job.progress)));
                return (
                  <article
                    key={`conversion-${job.id}`}
                    className={`image-card conversion-card ${failed ? "failed" : ""}`}
                  >
                    <div className="image-thumb video-conversion-thumb" aria-live="polite">
                      <span className="video-unsupported">
                        <strong>{failed ? "Conversion failed" : "Converting…"}</strong>
                        <small>{outputName}</small>
                        {!failed && (
                          <>
                            <span
                              className="video-progress-track"
                              role="progressbar"
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={progress}
                              aria-label={`Converting ${outputName}`}
                            >
                              <span
                                className="video-progress-fill"
                                style={{ width: `${progress}%` }}
                              />
                            </span>
                            <small>{progress}%</small>
                          </>
                        )}
                      </span>
                    </div>
                    <div className="image-card-meta">
                      <strong>{outputName}</strong>
                      <span className="muted">
                        {outputFolder || "root"} · placeholder · converting {job.path}
                      </span>
                      {failed && (
                        <span className="badge error" title={job.error ?? "Conversion failed"}>
                          {job.error ?? "Conversion failed"}
                        </span>
                      )}
                    </div>
                    <div className="button-row">
                      {failed ? (
                        <button
                          type="button"
                          className="button ghost small"
                          onClick={() => {
                            handledConversions.current.delete(job.id);
                            setConversions((current) =>
                              current.filter((entry) => entry.id !== job.id),
                            );
                          }}
                          title="Remove this failed conversion placeholder"
                        >
                          Dismiss
                        </button>
                      ) : (
                        <span className="muted">
                          Runs in the background; you can leave this page.
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
              {visible.map((video) => {
                const unplayable = video.playable === false;
                const audio = isAudioMediaPath(video.path);
                return (
                  <article key={video.path} className="image-card">
                    <a
                      href={video.url}
                      target="_blank"
                      rel="noreferrer"
                      className="image-thumb"
                      title={audio ? `Open “${video.name}” in a new tab` : `Open “${video.name}” full size in a new tab`}
                    >
                      {unplayable ? (
                        <span className="video-unsupported">
                          Browser can’t play this format
                          <small>{video.mime} · convert to MP4/H.264</small>
                        </span>
                      ) : audio ? (
                        <span className="video-unsupported">
                          <strong>♪ Audio</strong>
                          <small>{video.name}</small>
                        </span>
                      ) : (
                        <video src={video.url} muted preload="metadata" />
                      )}
                    </a>
                    <div className="image-card-meta">
                      <strong>{video.name}</strong>
                      <span className="muted">
                        {video.folder || "root"} · {(video.bytes / (1024 * 1024)).toFixed(1)} MB ·{" "}
                        {compactDateTime(video.modifiedAt)}
                      </span>
                      {unplayable && (
                        <span
                          className="badge error"
                          title="Convert this file to MP4/H.264 to use it on a display"
                        >
                          Not browser-playable
                        </span>
                      )}
                      {audio && (
                        <span
                          className="badge"
                          title="Assign this audio file as a backing track from the set-list item editor"
                        >
                          Backing track audio
                        </span>
                      )}
                    </div>
                    <div className="button-row">
                      {unplayable && (
                        <button
                          className="button primary small"
                          onClick={() => void convertVideo(video)}
                          disabled={!canWrite || Boolean(activeJobFor(video.path))}
                          title={
                            !canWrite
                              ? "Read-only access to media"
                              : activeJobFor(video.path)
                                ? "Conversion is already running in the background"
                                : `Convert “${video.name}” to MP4/H.264 in the background`
                          }
                        >
                          {activeJobFor(video.path)
                            ? activeJobFor(video.path)?.progress
                              ? `Converting ${Math.round(activeJobFor(video.path)?.progress ?? 0)}%…`
                              : "Converting…"
                            : "Convert to MP4"}
                        </button>
                      )}
                      <button
                        className="button danger small"
                        onClick={() => showLive(video)}
                        disabled={
                          !canWrite ||
                          unplayable ||
                          audio ||
                          live.status === "idle" ||
                          livePath === video.path
                        }
                        title={
                          audio
                            ? "Audio files are used as backing tracks from the set-list item editor"
                            : unplayable
                              ? "Convert this file to MP4/H.264 before showing it"
                              : !canWrite
                                ? "Read-only access to media"
                                : live.status === "idle"
                                  ? "Start a live session first"
                                  : `Append “${video.name}” to the live page queue and show it without changing the set list`
                        }
                      >
                        {livePath === video.path ? "Sending…" : "LIVE"}
                      </button>
                      <button
                        className="button primary small"
                        onClick={() => addToSetlist(video)}
                        disabled={
                          !canWrite ||
                          unplayable ||
                          audio ||
                          !targetSetlist ||
                          addingPath === video.path
                        }
                        title={
                          audio
                            ? "Audio files are used as backing tracks from the set-list item editor"
                            : unplayable
                              ? "Convert this file to MP4/H.264 before adding it"
                              : !canWrite
                                ? "Read-only access to media"
                                : targetSetlist
                                  ? `Add “${video.name}” to the selected set list`
                                  : "Choose a target set list first"
                        }
                      >
                        {addingPath === video.path ? "Adding…" : "+ setlist"}
                      </button>
                      <button
                        className="button ghost small"
                        onClick={() => addBackground(video)}
                        disabled={
                          !canWriteBackgrounds ||
                          video.playable === false ||
                          audio ||
                          backgroundPath === video.path
                        }
                        title={
                          audio
                            ? "Audio files cannot be used as visual backgrounds"
                            : video.playable === false
                              ? "Convert this file to MP4/H.264 before using it as a background"
                              : !canWriteBackgrounds
                                ? "Write access to Backgrounds is required"
                                : `Create a background from “${video.name}”`
                        }
                      >
                        {backgroundPath === video.path ? "Adding…" : "+bg"}
                      </button>
                      <button
                        className="button ghost small"
                        onClick={() => {
                          navigator.clipboard?.writeText(video.path);
                          notify("Media path copied");
                        }}
                        title="Copy this media file's library-relative path"
                      >
                        Copy path
                      </button>
                      <button
                        className="button ghost small danger-text"
                        onClick={() => remove(video)}
                        disabled={!canWrite}
                        title={
                          canWrite
                            ? `Delete “${video.name}” from the media library`
                            : "Read-only access to media"
                        }
                      >
                        Delete
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="muted">No media found.</p>
          )}
        </section>
      </div>
    </div>
  );
}
