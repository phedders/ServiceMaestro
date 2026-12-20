import { useEffect, useMemo, useState } from "react";
import {
  normalizeSearchText,
  type VideoAsset,
  type LiveState,
  type SetlistSummary,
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
  const root: FolderNode = { name: "All videos", path: "", children: [], count: videos.length };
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
        title={node.path ? `Show videos in “${node.name}”` : "Show all videos"}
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
  const [search, setSearch] = useSessionState("videos:search", "");
  const [folder, setFolder] = useSessionState("videos:folder", "");
  const [uploadFolder, setUploadFolder] = useState("uploads");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const result = await api.videos();
      setVideos(result.videos);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not load videos", "error");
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

  async function upload() {
    if (!file || !canWrite) return;
    setUploading(true);
    try {
      const result = await api.uploadVideo(file, uploadFolder);
      setFile(null);
      await load();
      notify(`Uploaded ${result.video.name}`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not upload video", "error");
    } finally {
      setUploading(false);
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
            <h2>Videos</h2>
            <p className="muted">
              Browse folders under <code>library/videos</code>, search globally or upload new videos.
            </p>
          </div>
          <div className="button-row">
            <span className="muted">{videos.length} videos</span>
            <button
              className="button ghost small"
              onClick={() => void load()}
              disabled={loading}
              title="Rescan the video library folder"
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
            placeholder="Search all videos and folders…"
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
            accept="video/mp4,video/x-m4v,video/webm,video/ogg,video/quicktime"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            disabled={!canWrite}
            title="Choose a video file to upload"
          />
          <button
            className="button primary"
            onClick={upload}
            disabled={!canWrite || !file || uploading}
            title={
              !canWrite
                ? "Read-only access to videos"
                : file
                  ? `Upload “${file.name}” to the chosen folder`
                  : "Choose a video file before uploading"
            }
          >
            {uploading ? "Uploading…" : "Upload video"}
          </button>
        </div>
        <p className="hint">
          Search ignores the selected folder. MP4, M4V, WebM, OGV, MOV and MKV play directly;
          MPEG, WMV, AVI and transport-stream files are listed for management but must be
          converted to MP4/H.264 before a browser display can use them. Large files can also be
          synced directly into the folder.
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
            <h3>{query ? `Search: “${search}”` : folder || "All videos"}</h3>
            <span className="muted">{visible.length}</span>
          </div>
          {loading ? (
            <p className="muted">Loading videos…</p>
          ) : visible.length ? (
            <div className="image-grid">
              {visible.map((video) => {
                const unplayable = video.playable === false;
                return (
                  <article key={video.path} className="image-card">
                    <a
                      href={video.url}
                      target="_blank"
                      rel="noreferrer"
                      className="image-thumb"
                      title={`Open “${video.name}” full size in a new tab`}
                    >
                      {unplayable ? (
                        <span className="video-unsupported">
                          Browser can’t play this format
                          <small>{video.mime} · convert to MP4/H.264</small>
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
                    </div>
                    <div className="button-row">
                      <button
                        className="button danger small"
                        onClick={() => showLive(video)}
                        disabled={
                          !canWrite ||
                          unplayable ||
                          live.status === "idle" ||
                          livePath === video.path
                        }
                        title={
                          unplayable
                            ? "Convert this file to MP4/H.264 before showing it"
                            : !canWrite
                              ? "Read-only access to videos"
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
                          !canWrite || unplayable || !targetSetlist || addingPath === video.path
                        }
                        title={
                          unplayable
                            ? "Convert this file to MP4/H.264 before adding it"
                            : !canWrite
                              ? "Read-only access to videos"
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
                          backgroundPath === video.path
                        }
                        title={
                          video.playable === false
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
                          notify("Video path copied");
                        }}
                        title="Copy this video's library-relative path"
                      >
                        Copy path
                      </button>
                      <button
                        className="button ghost small danger-text"
                        onClick={() => remove(video)}
                        disabled={!canWrite}
                        title={
                          canWrite
                            ? `Delete “${video.name}” from the video library`
                            : "Read-only access to videos"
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
            <p className="muted">No videos found.</p>
          )}
        </section>
      </div>
    </div>
  );
}
