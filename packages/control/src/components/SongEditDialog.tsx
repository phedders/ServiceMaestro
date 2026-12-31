import { useEffect, useState } from "react";
import {
  formatVerseOrder,
  parseVerseOrder,
  type Song,
  type SongExternalLink,
} from "@sm/shared";
import { api, ApiError } from "../api";
import { changeList } from "../form-changes";
import { usePageAccess } from "../page-access";
import { PageContentEditor } from "./PageContentEditor";
import { SaveButton } from "./SaveButton";
import { SongExternalLinksEditor } from "./SongExternalLinksEditor";
import { VerseOrderEditor } from "./VerseOrderEditor";

const EMPTY = {
  title: "",
  alternateTitles: "",
  author: "",
  copyright: "",
  ccli: "",
  key: "",
  verseOrder: "",
  lyricsMarkdown: false,
  lyrics: "",
  songSelectInfo: "",
  externalLinks: [] as SongExternalLink[],
  approved: false,
  approvedBy: "",
  approvedAt: null as string | null,
  source: "manual",
  sourceRef: null as string | null,
};

function formFromSong(song: Song) {
  return {
    title: song.title,
    alternateTitles: song.alternateTitles ?? "",
    author: song.author ?? "",
    copyright: song.copyright ?? "",
    ccli: song.ccli ?? "",
    key: song.key ?? "",
    verseOrder: song.verseOrder ?? "",
    lyricsMarkdown: song.lyricsMarkdown,
    lyrics: song.lyrics,
    songSelectInfo: song.songSelectInfo ?? "",
    externalLinks: song.externalLinks ?? [],
    approved: Boolean(song.approvedBy),
    approvedBy: song.approvedBy ?? "",
    approvedAt: song.approvedAt,
    source: song.source,
    sourceRef: song.sourceRef,
  };
}

export function SongEditDialog({
  songId,
  notify,
  onSaved,
  onClose,
}: {
  songId: string;
  notify: (text: string, kind?: "info" | "error") => void;
  onSaved: (song: Song) => void;
  onClose: () => void;
}) {
  const { canApproveSongs } = usePageAccess();
  const [form, setForm] = useState({ ...EMPTY });
  const [baseline, setBaseline] = useState({ ...EMPTY });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .song(songId)
      .then((result) => {
        if (cancelled) return;
        const next = formFromSong(result.song);
        setForm(next);
        setBaseline(next);
      })
      .catch((error) => {
        if (cancelled) return;
        notify(error instanceof ApiError ? error.message : "Could not load song", "error");
        onClose();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [songId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function save() {
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      const result = await api.updateSong(songId, {
        title: form.title.trim(),
        alternateTitles: form.alternateTitles.trim() || null,
        author: form.author.trim() || null,
        copyright: form.copyright.trim() || null,
        ccli: form.ccli.trim() || null,
        key: form.key.trim() || null,
        verseOrder: formatVerseOrder(parseVerseOrder(form.verseOrder)),
        lyricsMarkdown: form.lyricsMarkdown,
        lyrics: form.lyrics,
        songSelectInfo: form.songSelectInfo.trim() || null,
        externalLinks: form.externalLinks
          .map((link) => ({
            url: link.url.trim(),
            label: link.label?.trim() || null,
            provider: link.provider?.trim() || null,
          }))
          .filter((link) => link.url),
        ...(canApproveSongs && form.approved !== baseline.approved
          ? { approved: form.approved }
          : {}),
      });
      const next = formFromSong(result.song);
      setForm(next);
      setBaseline(next);
      notify("Song saved");
      onSaved(result.song);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save song", "error");
    } finally {
      setSaving(false);
    }
  }

  const changes = changeList([
    { label: "Title", before: baseline.title, after: form.title },
    {
      label: "Alternative titles",
      before: baseline.alternateTitles,
      after: form.alternateTitles,
    },
    { label: "Author", before: baseline.author, after: form.author },
    { label: "Copyright", before: baseline.copyright, after: form.copyright },
    { label: "CCLI", before: baseline.ccli, after: form.ccli },
    { label: "Key", before: baseline.key, after: form.key },
    { label: "Verse order", before: baseline.verseOrder, after: form.verseOrder },
    { label: "Lyrics", before: baseline.lyrics, after: form.lyrics },
    {
      label: "Lyrics format",
      before: baseline.lyricsMarkdown ? "Markdown" : "Plain text",
      after: form.lyricsMarkdown ? "Markdown" : "Plain text",
    },
    {
      label: "SongSelect info",
      before: baseline.songSelectInfo,
      after: form.songSelectInfo,
    },
    {
      label: "External links",
      before: baseline.externalLinks.map((link) => link.url).join(", "),
      after: form.externalLinks.map((link) => link.url).join(", "),
    },
    {
      label: "Approved",
      before: baseline.approved ? "Yes" : "No",
      after: form.approved ? "Yes" : "No",
    },
  ]);

  return (
    <div
      className="alt-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="alt-modal song-edit-modal" role="dialog" aria-modal="true">
        <div className="alt-modal-heading">
          <div>
            <h3>Edit song</h3>
            <p className="muted">Quick metadata and lyric changes are saved to the shared library.</p>
          </div>
          <div className="button-row">
            <button className="button ghost small" onClick={onClose} title="Close without saving">
              Close
            </button>
            <SaveButton
              label="Save song"
              savingLabel="Saving…"
              onClick={() => void save()}
              changes={changes}
              disabled={loading || !form.title.trim()}
              disabledTitle={loading ? "Loading song…" : "Enter a song title first"}
              saving={saving}
              title="Save these changes to the shared song library"
              small
            />
          </div>
        </div>

        {loading ? (
          <p className="muted">Loading song…</p>
        ) : (
          <>
            <div className="meta-grid">
              <label className="grow">
                Title
                <input
                  value={form.title}
                  onChange={(event) => setForm({ ...form, title: event.target.value })}
                  autoFocus
                />
              </label>
              <label className="grow">
                Alternative titles
                <input
                  value={form.alternateTitles}
                  onChange={(event) =>
                    setForm({ ...form, alternateTitles: event.target.value })
                  }
                  placeholder="Other names, separated by commas or new lines"
                />
              </label>
              <label>
                Author
                <input
                  value={form.author}
                  onChange={(event) => setForm({ ...form, author: event.target.value })}
                />
              </label>
              <label>
                CCLI
                <input
                  value={form.ccli}
                  onChange={(event) => setForm({ ...form, ccli: event.target.value })}
                />
              </label>
              <label>
                Key
                <input
                  value={form.key}
                  onChange={(event) => setForm({ ...form, key: event.target.value })}
                  placeholder="G"
                />
              </label>
              <label className="grow">
                Copyright
                <input
                  value={form.copyright}
                  onChange={(event) => setForm({ ...form, copyright: event.target.value })}
                />
              </label>
              <label className="grow">
                Approved by
                <input
                  value={form.approvedBy || "Not approved"}
                  readOnly
                  title={
                    form.approvedAt
                      ? `Approved ${new Date(form.approvedAt).toLocaleString()}`
                      : "This song has not been approved"
                  }
                />
              </label>
              <label>
                Source
                <input
                  value={form.source || "manual"}
                  readOnly
                  title={form.sourceRef ?? undefined}
                />
              </label>
              <label
                className="checkbox"
                title={
                  canApproveSongs
                    ? "Tick to record your username as the song approver"
                    : "You do not have permission to approve songs"
                }
              >
                <input
                  type="checkbox"
                  checked={form.approved}
                  disabled={!canApproveSongs}
                  onChange={(event) =>
                    setForm({ ...form, approved: event.target.checked })
                  }
                />
                Approved
              </label>
              <div className="grow meta-verse-order">
                <VerseOrderEditor
                  value={form.verseOrder || null}
                  lyrics={form.lyrics}
                  onChange={(value) => setForm({ ...form, verseOrder: value ?? "" })}
                  hint="Drag page names from the lyrics into the order. Use the bin to remove one and drag chips to reorder."
                />
              </div>
            </div>

            <SongExternalLinksEditor
              value={form.externalLinks}
              onChange={(externalLinks) => setForm({ ...form, externalLinks })}
              songTitle={form.title}
              songAuthor={form.author}
            />

            <label className="songselect-info-field">
              SongSelect info
              <textarea
                value={form.songSelectInfo}
                onChange={(event) =>
                  setForm({ ...form, songSelectInfo: event.target.value })
                }
                rows={3}
                placeholder="Copyright, CCLI and licence text captured from a SongSelect sheet"
              />
            </label>

            <label className="checkbox markdown-field">
              <input
                type="checkbox"
                checked={form.lyricsMarkdown}
                onChange={(event) =>
                  setForm({ ...form, lyricsMarkdown: event.target.checked })
                }
              />
              <span>
                Enable inline Markdown styling in song lyrics
                <small>
                  Supports <code>**bold**</code>, <code>*italic*</code>, <code>~~strike~~</code>{" "}
                  and <code>==highlight==</code>.
                </small>
              </span>
            </label>

            <div className="lyrics-field">
              <span className="field-label">Lyrics and chords</span>
              <PageContentEditor
                value={form.lyrics}
                onChange={(lyrics) => setForm({ ...form, lyrics })}
                rows={16}
                placeholder={`[Verse 1]\nA[C]mazing grace, how [G]sweet the sound\nThat saved a [D]wretch like [A]me`}
              />
            </div>
            <p className="hint">
              Chords go in square brackets before the syllable. A line such as{" "}
              <code>[Verse 1]</code> becomes a section label.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
