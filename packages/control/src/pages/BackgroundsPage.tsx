import { useEffect, useState } from "react";
import type { BackgroundAsset, BackgroundColors, VideoAsset } from "@sm/shared";
import { api, ApiError } from "../api";
import { SaveButton } from "../components/SaveButton";
import { SearchableSelect } from "../components/SearchableSelect";
import { changeList } from "../form-changes";
import { ReadOnlyFieldset, usePageAccess } from "../page-access";

const DEFAULT_COLORS: BackgroundColors = {
  background: "#07111f",
  primary: "#4cc2ff",
  secondary: "#a78bfa",
  accent: "#fb7185",
};

export default function BackgroundsPage({
  notify,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { canWrite } = usePageAccess();
  const [backgrounds, setBackgrounds] = useState<BackgroundAsset[]>([]);
  const [colors, setColors] = useState<BackgroundColors>(DEFAULT_COLORS);
  const [savedColors, setSavedColors] = useState<BackgroundColors>(DEFAULT_COLORS);
  const [loading, setLoading] = useState(true);
  const [savingColors, setSavingColors] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [videos, setVideos] = useState<VideoAsset[]>([]);
  const [videoPath, setVideoPath] = useState("");
  const [videoName, setVideoName] = useState("");
  const [addingVideo, setAddingVideo] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");

  async function load() {
    const result = await api.backgrounds();
    setBackgrounds(result.backgrounds);
    setColors(result.colors);
    setSavedColors(result.colors);
  }

  useEffect(() => {
    load()
      .catch((error) =>
        notify(error instanceof ApiError ? error.message : "Could not load backgrounds", "error"),
      )
      .finally(() => setLoading(false));
    api.videos().then((result) => setVideos(result.videos)).catch(() => undefined);
  }, []);

  async function addVideoBackground() {
    if (!videoPath || !canWrite) return;
    setAddingVideo(true);
    try {
      await api.createBackground({
        name: videoName.trim() || videoPath.split("/").pop() || "Video background",
        kind: "video",
        imagePath: videoPath,
        useGlobalColors: false,
        colors,
      });
      setVideoPath("");
      setVideoName("");
      await load();
      notify("Video background added");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not add video background", "error");
    } finally {
      setAddingVideo(false);
    }
  }

  async function saveColors() {
    setSavingColors(true);
    try {
      const result = await api.saveBackgroundColors(colors);
      setColors(result.colors);
      setSavedColors(result.colors);
      await load();
      notify("Background colour theme saved");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save colours", "error");
    } finally {
      setSavingColors(false);
    }
  }

  async function uploadBackground() {
    if (!file || !canWrite) return;
    setUploading(true);
    try {
      const uploaded = await api.uploadImage(file, "backgrounds");
      await api.createBackground({
        name: name.trim() || uploaded.image.name,
        kind: "image",
        imagePath: uploaded.image.path,
        useGlobalColors: false,
        colors,
      });
      setName("");
      setFile(null);
      await load();
      notify("Image background added");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not add background", "error");
    } finally {
      setUploading(false);
    }
  }

  async function renameBackground(background: BackgroundAsset) {
    if (!canWrite || renamingId) return;
    const nextName = editingName.trim();
    if (!nextName) {
      notify("Enter a background name", "error");
      return;
    }
    if (nextName === background.name) {
      setEditingId(null);
      return;
    }
    setRenamingId(background.id);
    try {
      await api.updateBackground(background.id, {
        name: nextName,
        kind: background.kind,
        preset: background.preset,
        imagePath: background.imagePath,
        useGlobalColors: background.useGlobalColors,
        colors: background.colors,
      });
      setEditingId(null);
      setEditingName("");
      await load();
      notify(`Background renamed to “${nextName}”`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not rename background", "error");
    } finally {
      setRenamingId(null);
    }
  }

  async function toggleGlobalColors(background: BackgroundAsset) {
    if (!canWrite) return;
    try {
      await api.updateBackground(background.id, {
        name: background.name,
        kind: background.kind,
        preset: background.preset,
        imagePath: background.imagePath,
        useGlobalColors: !background.useGlobalColors,
        colors: background.colors,
      });
      await load();
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not update background", "error");
    }
  }

  async function remove(background: BackgroundAsset) {
    if (!canWrite || !confirm(`Delete background “${background.name}”?`)) return;
    try {
      await api.deleteBackground(background.id);
      await load();
      notify("Background deleted");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not delete background", "error");
    }
  }

  if (loading) return <div className="panel">Loading backgrounds…</div>;

  const colorChanges = changeList([
    { label: "Background", before: savedColors.background, after: colors.background },
    { label: "Primary", before: savedColors.primary, after: colors.primary },
    { label: "Secondary", before: savedColors.secondary, after: colors.secondary },
    { label: "Accent", before: savedColors.accent, after: colors.accent },
  ]);

  return (
    <div className="backgrounds-page">
      <ReadOnlyFieldset className="panel">
        <div className="panel-heading">
          <div>
            <h2>Global background colours</h2>
            <p className="muted">
              Animated backgrounds can use these colours instead of their own preset palette. The
              global palette is shared through the set lists repository.
            </p>
          </div>
          <SaveButton
            label="Save colours"
            savingLabel="Saving…"
            onClick={saveColors}
            changes={colorChanges}
            saving={savingColors}
            title="Save the global background colour theme"
          />
        </div>
        <div className="background-colors-grid">
          {(
            [
              ["background", "Background"],
              ["primary", "Primary"],
              ["secondary", "Secondary"],
              ["accent", "Accent"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="color"
                value={colors[key]}
                onChange={(event) => setColors({ ...colors, [key]: event.target.value })}
              />
            </label>
          ))}
        </div>
      </ReadOnlyFieldset>

      <ReadOnlyFieldset className="panel">
        <div className="panel-heading">
          <div>
            <h2>Add image background</h2>
            <p className="muted">PNG, JPEG, GIF, WebP, AVIF or SVG. Animated GIF/WebP/SVG animate automatically.</p>
          </div>
        </div>
        <div className="background-upload">
          <input
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            title="Choose a background image file"
          />
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Background name (optional)"
          />
          <button
            className="button"
            onClick={uploadBackground}
            disabled={!file || uploading}
            title="Upload this image into the background library"
          >
            {uploading ? "Uploading…" : "Add image background"}
          </button>
        </div>
      </ReadOnlyFieldset>

      <ReadOnlyFieldset className="panel">
        <div className="panel-heading">
          <div>
            <h2>Add video background</h2>
            <p className="muted">
              Videos from the video library loop continuously with audio muted. Use them as a
              set-list or item background.
            </p>
          </div>
        </div>
        <div className="background-upload">
          <SearchableSelect
            value={videoPath}
            onChange={(path) => {
              setVideoPath(path);
              if (!videoName.trim()) {
                setVideoName(path.split("/").pop() ?? "");
              }
            }}
            options={videos
              .filter((video) => video.playable !== false)
              .map((video) => ({
                value: video.path,
                label: `${video.folder ? `${video.folder}/` : ""}${video.name}`,
                searchText: video.path,
              }))}
            placeholder="Choose a video…"
            searchPlaceholder="Search videos…"
            title="Choose a video background"
          />
          <input
            value={videoName}
            onChange={(event) => setVideoName(event.target.value)}
            placeholder="Background name (optional)"
          />
          <button
            className="button"
            onClick={addVideoBackground}
            disabled={!videoPath || addingVideo}
            title="Add this video to the background library"
          >
            {addingVideo ? "Adding…" : "Add video background"}
          </button>
        </div>
      </ReadOnlyFieldset>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Background library</h2>
            <p className="muted">{backgrounds.length} backgrounds</p>
          </div>
        </div>
        <div className="background-grid">
          {backgrounds.map((background) => (
            <article key={background.id} className="background-card">
              <div
                className="background-preview"
                dangerouslySetInnerHTML={{ __html: background.render }}
              />
              <div className="background-card-body">
                <div>
                  {editingId === background.id ? (
                    <div className="background-name-edit">
                      <input
                        value={editingName}
                        onChange={(event) => setEditingName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void renameBackground(background);
                          } else if (event.key === "Escape") {
                            setEditingId(null);
                            setEditingName("");
                          }
                        }}
                        autoFocus
                        maxLength={120}
                        placeholder="Background name"
                        disabled={renamingId === background.id}
                        title="Edit the background name"
                      />
                      <button
                        type="button"
                        className="button primary small"
                        onClick={() => void renameBackground(background)}
                        disabled={renamingId === background.id || !editingName.trim()}
                        title="Save the background name"
                      >
                        {renamingId === background.id ? "Saving…" : "Save"}
                      </button>
                      <button
                        type="button"
                        className="button ghost small"
                        onClick={() => {
                          setEditingId(null);
                          setEditingName("");
                        }}
                        disabled={renamingId === background.id}
                        title="Cancel renaming"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <strong>{background.name}</strong>
                  )}
                  <span className="muted">
                    {background.kind.toUpperCase()}
                    {background.preset ? ` · ${background.preset}` : ""}
                    {background.useGlobalColors ? " · global colours" : ""}
                  </span>
                </div>
                <div className="button-row">
                  <button
                    className="button ghost small"
                    onClick={() => {
                      setEditingId(background.id);
                      setEditingName(background.name);
                    }}
                    disabled={!canWrite || renamingId !== null}
                    title={
                      canWrite
                        ? `Edit the name of “${background.name}”`
                        : "Read-only access to backgrounds"
                    }
                  >
                    Rename
                  </button>
                  <button
                    className="button ghost small"
                    onClick={() => toggleGlobalColors(background)}
                    disabled={!canWrite}
                    title={
                      !canWrite
                        ? "Read-only access to backgrounds"
                        : background.useGlobalColors
                          ? "Use this background's own preset colours"
                          : "Use the global background colour theme"
                    }
                  >
                    {background.useGlobalColors ? "Use own colours" : "Use global colours"}
                  </button>
                  <button
                    className="button ghost small danger-text"
                    onClick={() => remove(background)}
                    disabled={!canWrite}
                    title={
                      canWrite
                        ? `Delete “${background.name}”`
                        : "Read-only access to backgrounds"
                    }
                  >
                    Delete
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
