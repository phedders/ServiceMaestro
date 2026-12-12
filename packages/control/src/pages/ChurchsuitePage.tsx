import { useEffect, useState } from "react";
import {
  inferServiceTimeFromText,
  type BibleLayout,
  type ChurchSuiteImportReport,
  type ChurchSuitePlanPreview,
  type ChurchSuitePlanSummary,
  type ChurchSuiteSyncPreview,
  type SiteScraperImportResult,
  type SiteScraperProviderSummary,
} from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";
import { ChurchSuiteSyncDialog } from "../components/ChurchSuiteSyncDialog";
import { EyeIcon } from "../components/Icons";
import { IsoDateInput } from "../components/IsoDateInput";
import { SiteSongLookupDialog } from "../components/SiteSongLookupDialog";
import { SongLyricsDialog } from "../components/SongLyricsDialog";
import { ReadOnlyFieldset, usePageAccess } from "../page-access";
import { compactDate } from "../service-date";
import { useSessionState } from "../session-state";

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function defaultRange(): { from: string; to: string } {
  const today = new Date();
  const from = new Date(today);
  from.setDate(from.getDate() - 30);
  const to = new Date(today);
  to.setDate(to.getDate() + 120);
  return { from: isoDate(from), to: isoDate(to) };
}

function thisMonthRange(): { from: string; to: string } {
  const from = new Date();
  const to = new Date(from);
  const day = to.getDate();
  to.setDate(1);
  to.setMonth(to.getMonth() + 1);
  const lastDay = new Date(to.getFullYear(), to.getMonth() + 1, 0).getDate();
  to.setDate(Math.min(day, lastDay));
  return { from: isoDate(from), to: isoDate(to) };
}

function planName(plan: ChurchSuitePlanSummary): string {
  return `${compactDate(plan.date)} · ${plan.time?.slice(0, 5) ?? "no time"} · ${plan.name}`;
}

export default function ChurchsuitePage({
  notify,
  onOpenSetlists,
}: {
  notify: (text: string, kind?: "info" | "error") => void;
  onOpenSetlists: () => void;
}) {
  const { canWrite } = usePageAccess();
  const { songSelectEnabled } = useAdapters();
  const range = defaultRange();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [status, setStatus] = useState("published");
  const [plans, setPlans] = useState<ChurchSuitePlanSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedPlan, setSelectedPlan] = useSessionState<number | null>(
    "churchsuite:selected-plan",
    null,
  );
  const [preview, setPreview] = useState<ChurchSuitePlanPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [importName, setImportName] = useState("");
  const [importDate, setImportDate] = useState(isoDate(new Date()));
  const [importTime, setImportTime] = useState("");
  const [importing, setImporting] = useState(false);
  const [syncUpdates, setSyncUpdates] = useState(true);
  const [syncPreview, setSyncPreview] = useState<ChurchSuiteSyncPreview | null>(null);
  const [report, setReport] = useState<ChurchSuiteImportReport | null>(null);
  const [songSelections, setSongSelections] = useState<Record<number, string>>({});
  const [bibleLayouts, setBibleLayouts] = useState<Record<number, BibleLayout>>({});
  const [includedSkipped, setIncludedSkipped] = useState<Set<number>>(() => new Set());
  const [lyricsPreview, setLyricsPreview] = useState<{
    title: string;
    author: string | null;
    copyright: string | null;
    ccli: string | null;
    lyrics: string;
  } | null>(null);
  const [lyricsLoadingId, setLyricsLoadingId] = useState<string | null>(null);
  const [siteProvider, setSiteProvider] = useState<SiteScraperProviderSummary | null>(null);
  const [lookup, setLookup] = useState<{ itemId: number; query: string } | null>(null);

  async function loadPlans(rangeOverride?: { from: string; to: string }) {
    setLoading(true);
    setReport(null);
    try {
      const result = await api.churchsuitePlans({
        from: rangeOverride?.from ?? from,
        to: rangeOverride?.to ?? to,
        status,
      });
      const next = [...(result.plans.data ?? [])].sort((a, b) =>
        `${b.date}T${b.time ?? ""}`.localeCompare(`${a.date}T${a.time ?? ""}`),
      );
      setPlans(next);
      const restoredPlan = selectedPlan
        ? next.find((plan) => plan.id === selectedPlan)
        : undefined;
      if (selectedPlan !== null && !restoredPlan) setSelectedPlan(null);
      else if (restoredPlan && !preview) void openPlan(restoredPlan);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not load ChurchSuite plans", "error");
    } finally {
      setLoading(false);
    }
  }

  function applyThisMonth() {
    const range = thisMonthRange();
    setFrom(range.from);
    setTo(range.to);
    void loadPlans(range);
  }

  useEffect(() => {
    loadPlans();
  }, []);

  useEffect(() => {
    if (!songSelectEnabled) {
      setSiteProvider(null);
      return;
    }
    api
      .siteScrapingProviders()
      .then((result) => {
        setSiteProvider(result.providers.find((provider) => provider.activeSource) ?? null);
      })
      .catch(() => setSiteProvider(null));
  }, [songSelectEnabled]);

  useEffect(() => {
    if (!lyricsPreview) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLyricsPreview(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [lyricsPreview]);

  async function previewLyrics(candidate: { id: string; title: string }) {
    setLyricsLoadingId(candidate.id);
    try {
      const result = await api.song(candidate.id);
      setLyricsPreview({
        title: result.song.title,
        author: result.song.author,
        copyright: result.song.copyright,
        ccli: result.song.ccli,
        lyrics: result.song.lyrics,
      });
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not load song lyrics", "error");
    } finally {
      setLyricsLoadingId(null);
    }
  }

  async function openPlan(plan: ChurchSuitePlanSummary) {
    setSelectedPlan(plan.id);
    setPreview(null);
    setPreviewLoading(true);
    setReport(null);
    setSyncPreview(null);
    try {
      const result = await api.churchsuitePlanPreview(plan.id);
      setPreview(result.preview);
      setSongSelections(
        Object.fromEntries(
          result.preview.items
            .filter((item) => item.matchedSong)
            .map((item) => [item.id, item.matchedSong!.id]),
        ),
      );
      setBibleLayouts(
        Object.fromEntries(
          result.preview.items
            .filter((item) => item.reading)
            .map((item) => [item.id, "verses" as BibleLayout]),
        ),
      );
      setIncludedSkipped(new Set());
      setSyncUpdates(true);
      const existing = result.preview.existingSetlist;
      setImportName(
        existing?.name ??
          `${compactDate(result.preview.plan.date)}-${result.preview.plan.name}`.slice(0, 200),
      );
      setImportDate(existing?.serviceDate ?? result.preview.plan.date);
      setImportTime(
        existing?.serviceTime?.slice(0, 5) ??
          inferServiceTimeFromText(result.preview.plan.name) ??
          result.preview.plan.time?.slice(0, 5) ??
          "",
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not load ChurchSuite plan", "error");
    } finally {
      setPreviewLoading(false);
    }
  }

  function linkImportedSong(itemId: number, song: SiteScraperImportResult["song"]) {
    setSongSelections((current) => ({ ...current, [itemId]: song.id }));
    setPreview((current) => {
      if (!current) return current;
      const items = current.items.map((item) => {
        if (item.id !== itemId) return item;
        return {
          ...item,
          action: "song" as const,
          matchedSong: { id: song.id, title: song.title, key: item.key },
          matchCandidates: [
            {
              id: song.id,
              title: song.title,
              alternateTitles: null,
              author: null,
              copyright: null,
              ccli: song.ccli,
              key: item.key,
              firstLines: "",
              score: 100,
              priority: 0,
              reasons: ["Imported from SongSelect"],
            },
            ...item.matchCandidates.filter((candidate) => candidate.id !== song.id),
          ],
        };
      });
      return {
        ...current,
        items,
        matchedCount: items.filter((item) => item.matchedSong).length,
        placeholderCount: items.filter((item) => item.action === "placeholder").length,
        emptyCount: items.filter((item) => item.action === "empty").length,
      };
    });
  }

  function toggleSkippedItem(id: number) {
    setIncludedSkipped((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function importPayload() {
    if (!preview) return null;
    return {
      name: importName.trim() || undefined,
      serviceDate: importDate,
      serviceTime: importTime || null,
      songSelections: Object.fromEntries(
        Object.entries(songSelections).map(([itemId, songId]) => [itemId, songId]),
      ),
      bibleLayouts: Object.fromEntries(
        Object.entries(bibleLayouts).map(([itemId, layout]) => [itemId, layout]),
      ),
      includeSkipped: [...includedSkipped],
      syncChurchSuite: syncUpdates,
    };
  }

  async function runImport(mode: "create" | "sync") {
    if (!preview || !canWrite) return;
    const payload = importPayload();
    if (!payload) return;
    setImporting(true);
    setReport(null);
    try {
      const result = await api.importChurchsuitePlan(preview.plan.id, {
        ...payload,
        mode,
      });
      setReport(result.report);
      setSyncPreview(null);
      notify(
        mode === "sync"
          ? `Updated set list “${result.report.setlistName}”`
          : `Created set list “${result.report.setlistName}”`,
      );
    } catch (error) {
      notify(
        error instanceof ApiError
          ? error.message
          : mode === "sync"
            ? "Could not update set list"
            : "Could not create set list",
        "error",
      );
    } finally {
      setImporting(false);
    }
  }

  async function createSetlist() {
    if (!preview || !canWrite || importing) return;
    if (!preview.existingSetlist) {
      await runImport("create");
      return;
    }
    const payload = importPayload();
    if (!payload) return;
    setImporting(true);
    setReport(null);
    try {
      const result = await api.churchsuiteSyncPreview(preview.plan.id, payload);
      setSyncPreview(result.preview);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not check ChurchSuite plan changes",
        "error",
      );
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="churchsuite-page">
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>ChurchSuite planning</h2>
            <p className="muted">
              Pull published plans, review their service items and create a draft set list. This never
              changes the live session.
            </p>
          </div>
          <button
            className="button"
            onClick={() => void loadPlans()}
            disabled={loading}
            title="Fetch ChurchSuite plans using the selected date range and status"
          >
            {loading ? "Loading…" : "Reload plans"}
          </button>
        </div>
        <div className="churchsuite-filters">
          <label>
            From
            <IsoDateInput value={from} onChange={setFrom} />
          </label>
          <label>
            To
            <IsoDateInput value={to} onChange={setTo} />
          </label>
          <label>
            Status
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="published">Published</option>
              <option value="draft">Draft</option>
            </select>
          </label>
          <button
            className="button primary"
            onClick={() => loadPlans()}
            disabled={loading}
            title="Apply the selected date range and plan status"
          >
            Apply
          </button>
        </div>
        <div className="churchsuite-range-presets">
          <button
            className="button ghost small"
            onClick={applyThisMonth}
            disabled={loading}
            title="Set From to today and To to one month from now, then reload plans"
          >
            This Month
          </button>
        </div>
      </section>

      <div className="churchsuite-grid">
        <aside className="panel churchsuite-plans" data-key-list>
          <div className="panel-heading">
            <h3>Plans</h3>
            <span className="muted">{plans.length}</span>
          </div>
          {plans.map((plan) => (
            <button
              key={plan.id}
              data-key-list-item
              className={`churchsuite-plan ${plan.id === selectedPlan ? "current" : ""}`}
              onClick={() => openPlan(plan)}
              title={`Review ChurchSuite plan “${plan.name}”`}
            >
              <strong>{plan.name}</strong>
              <span>
                {compactDate(plan.date)} · {plan.time?.slice(0, 5) ?? "no time"} · {plan.status}
              </span>
            </button>
          ))}
          {!loading && !plans.length && (
            <p className="muted">No plans in this date range. Try widening the dates or changing status.</p>
          )}
        </aside>

        <section className="panel churchsuite-preview">
          {previewLoading && <p className="muted">Loading plan…</p>}
          {!previewLoading && !preview && (
            <div className="empty-state">
              <p className="muted">Choose a plan to review its items and create a set list.</p>
            </div>
          )}
          {preview && (
            <>
              <div className="panel-heading">
                <div>
                  <h2>{preview.plan.name}</h2>
                  <p className="muted">
                    {compactDate(preview.plan.date)} · {preview.plan.time?.slice(0, 5) ?? "no time"} ·{" "}
                    {preview.songCount} songs · {preview.matchedCount} matched ·{" "}
                    {preview.placeholderCount} text placeholders · {preview.emptyCount} empty
                  </p>
                </div>
              </div>

              <div className="cs-item-list">
                {preview.items.map((item) => {
                  const selected =
                    item.matchCandidates.find(
                      (candidate) =>
                        candidate.id === (songSelections[item.id] ?? item.matchedSong?.id),
                    ) ?? item.matchCandidates[0];
                  const canLookup =
                    songSelectEnabled &&
                    item.isSong &&
                    item.action !== "song" &&
                    Boolean(siteProvider);
                  const included = includedSkipped.has(item.id);
                  const readingLayout = bibleLayouts[item.id] ?? "verses";
                  return (
                    <div
                      key={item.id}
                      className={`cs-item-wrap ${
                        item.action === "song" && item.matchCandidates.length > 1
                          ? "has-matches"
                          : ""
                      } ${item.action === "skip" && included ? "included" : ""}`}
                    >
                      <div className={`cs-item ${item.action}`}>
                        <span className="cs-order">{item.order}</span>
                        <div className="cs-item-main">
                          <strong>{item.name || item.typeName || "(unnamed item)"}</strong>
                          <span className="muted">
                            {item.typeName}
                            {item.key ? ` · key ${item.key}` : ""}
                            {item.author ? ` · ${item.author}` : ""}
                          </span>
                          {item.notes && <span className="cs-notes">{item.notes}</span>}
                          {item.matchCandidates.length > 1 && (
                            <span className="cs-match-count">
                              {item.matchCandidates.length} possible local matches
                            </span>
                          )}
                          {canLookup && (
                            <button
                              type="button"
                              className="button ghost small cs-site-lookup"
                              onClick={() =>
                                setLookup({
                                  itemId: item.id,
                                  query: item.name || item.typeName || "worship song",
                                })
                              }
                              title="Search SongSelect for this song and link an imported song back to this item"
                            >
                              Lookup song in SongSelect
                            </button>
                          )}
                          {item.action === "skip" && (
                            <button
                              type="button"
                              className={`button ghost small cs-include-button ${
                                included ? "active" : ""
                              }`}
                              onClick={() => toggleSkippedItem(item.id)}
                              title={
                                included
                                  ? "Include this otherwise skipped ChurchSuite item in the draft"
                                  : "Override the skip and include this ChurchSuite item as a text placeholder"
                              }
                            >
                              {included ? "Included ✓" : "Include"}
                            </button>
                          )}
                        </div>
                        <span className={`cs-action ${item.action}`}>
                          {item.action === "song"
                            ? `Song: ${selected?.title ?? item.matchedSong?.title ?? ""}`
                            : item.action === "empty"
                              ? "Empty item"
                              : item.action === "placeholder" && item.reading
                                ? "Bible reading"
                                : item.action === "placeholder"
                                  ? item.isSong
                                    ? "No local match"
                                    : "Text placeholder"
                                  : included
                                    ? "Included"
                                    : "Skipped"}
                        </span>
                      </div>
                      {item.reading && (
                        <div className="cs-reading">
                          <div className="cs-reading-summary">
                            <strong>{item.reading.summary}</strong>
                            <span>{item.reading.preview}</span>
                          </div>
                          <div className="button-row">
                            <button
                              type="button"
                              className={`button small ${
                                readingLayout === "verses" ? "primary" : "ghost"
                              }`}
                              onClick={() =>
                                setBibleLayouts((current) => ({
                                  ...current,
                                  [item.id]: "verses",
                                }))
                              }
                              title="Import this Bible reading with each verse on its own line"
                            >
                              Add as line per verse
                            </button>
                            <button
                              type="button"
                              className={`button small ${
                                readingLayout === "paragraph" ? "primary" : "ghost"
                              }`}
                              onClick={() =>
                                setBibleLayouts((current) => ({
                                  ...current,
                                  [item.id]: "paragraph",
                                }))
                              }
                              title="Import this Bible reading as a continuous paragraph"
                            >
                              Add as paragraph
                            </button>
                          </div>
                        </div>
                      )}
                      {item.action === "song" && item.matchCandidates.length > 1 && (
                        <div className="cs-match-wrap">
                          <table className="cs-match-table">
                            <thead>
                              <tr>
                                <th>Use</th>
                                <th>Title</th>
                                <th>Author</th>
                                <th>CCLI</th>
                                <th>Key</th>
                                <th>Alternative titles / first lines</th>
                                <th>Lyrics</th>
                              </tr>
                            </thead>
                            <tbody>
                              {item.matchCandidates.map((candidate) => (
                                <tr
                                  key={candidate.id}
                                  className={
                                    candidate.id === (selected?.id ?? "") ? "selected" : ""
                                  }
                                >
                                  <td>
                                    <input
                                      type="radio"
                                      name={`cs-song-${item.id}`}
                                      checked={candidate.id === (selected?.id ?? "")}
                                      onChange={() =>
                                        setSongSelections((current) => ({
                                          ...current,
                                          [item.id]: candidate.id,
                                        }))
                                      }
                                      title={`Use “${candidate.title}” for this item`}
                                    />
                                  </td>
                                  <td>
                                    <strong>{candidate.title}</strong>
                                    <span className="cs-match-reasons">
                                      {candidate.reasons.join(" · ")}
                                    </span>
                                  </td>
                                  <td>{candidate.author || "—"}</td>
                                  <td>{candidate.ccli || "—"}</td>
                                  <td>{candidate.key || "—"}</td>
                                  <td>
                                    <span className="cs-match-meta">
                                      {candidate.alternateTitles || "No alternate titles"}
                                    </span>
                                    <span className="cs-match-lyrics">{candidate.firstLines}</span>
                                  </td>
                                  <td className="cs-preview-cell">
                                    <button
                                      type="button"
                                      className="button ghost small cs-eye-button"
                                      onClick={() => previewLyrics(candidate)}
                                      disabled={lyricsLoadingId === candidate.id}
                                      title={`Preview all lyrics for “${candidate.title}”`}
                                      aria-label={`Preview lyrics for ${candidate.title}`}
                                    >
                                      {lyricsLoadingId === candidate.id ? "…" : <EyeIcon />}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <ReadOnlyFieldset className="cs-import-form">
                <label>
                  Set-list name
                  <input value={importName} onChange={(event) => setImportName(event.target.value)} />
                </label>
                <label>
                  Service date
                  <IsoDateInput value={importDate} onChange={setImportDate} />
                </label>
                <label>
                  Service time
                  <input
                    type="time"
                    value={importTime}
                    onChange={(event) => setImportTime(event.target.value)}
                  />
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={syncUpdates}
                    onChange={(event) => setSyncUpdates(event.target.checked)}
                    disabled={Boolean(preview.existingSetlist)}
                  />
                  Sync updates from ChurchSuite
                </label>
                <button
                  className="button primary"
                  onClick={createSetlist}
                  disabled={importing}
                  title={
                    preview.existingSetlist
                      ? "Review ChurchSuite changes and update the existing set list"
                      : "Create a draft set list from this plan without changing the live session"
                  }
                >
                  {importing
                    ? preview.existingSetlist
                      ? "Checking changes…"
                      : "Creating…"
                    : preview.existingSetlist
                      ? "Review and update…"
                      : "Create set list"}
                </button>
              </ReadOnlyFieldset>
              {preview.existingSetlist && (
                <p className="hint">
                  This plan is already linked to “{preview.existingSetlist.name}”. The button reviews
                  what changed in ChurchSuite and updates that set list instead of creating a
                  duplicate.
                </p>
              )}
              <p className="hint">
                Matched songs link to the local song library. Unmatched songs and named non-song items
                become editable text placeholders. The draft is not sent live automatically.
                Leave “Sync updates from ChurchSuite” on to keep the set list linked for future
                reviews, or turn it off to create a one-time manual copy.
              </p>

              {report && (
                <div className="cs-report">
                  <strong>
                    {report.mode === "updated" ? "Updated" : "Created"} “{report.setlistName}”
                  </strong>
                  {report.mode === "updated" ? (
                    <span>
                      {report.added} added · {report.updated} changed · {report.removed} removed ·{" "}
                      {report.unchanged} unchanged
                      {report.manual > 0 ? ` · ${report.manual} manual kept` : ""}
                    </span>
                  ) : (
                    <span>
                      {report.itemCount} items · {report.songsMatched} songs matched ·{" "}
                      {report.placeholders} placeholders · {report.emptyItems} empty ·{" "}
                      {report.skipped} skipped
                    </span>
                  )}
                  <button
                    className="button ghost small"
                    onClick={onOpenSetlists}
                    title="Open Set lists to review and edit the draft"
                  >
                    Open set lists
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <SongLyricsDialog song={lyricsPreview} onClose={() => setLyricsPreview(null)} />
      {syncPreview && (
        <ChurchSuiteSyncDialog
          preview={syncPreview}
          busy={importing}
          onSync={() => void runImport("sync")}
          onCreateNew={() => void runImport("create")}
          onClose={() => setSyncPreview(null)}
        />
      )}
      {lookup && songSelectEnabled && siteProvider && (
        <SiteSongLookupDialog
          provider={siteProvider}
          initialQuery={lookup.query}
          notify={notify}
          onImported={(song) => {
            linkImportedSong(lookup.itemId, song);
            setLookup(null);
          }}
          onClose={() => setLookup(null)}
        />
      )}
    </div>
  );
}
