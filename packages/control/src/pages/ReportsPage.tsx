import { useEffect, useMemo, useState } from "react";
import {
  REPORT_EXPORT_FORMATS,
  type ReportExportFormat,
  type SongUsageReport,
} from "@sm/shared";
import { api, ApiError } from "../api";

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function defaultRange(): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 1);
  from.setUTCDate(from.getUTCDate() + 1);
  return { from: isoDate(from), to: isoDate(to) };
}

function compactDates(report: SongUsageReport["rows"][number]): string {
  const dates = report.dates.map((entry) => entry.date);
  if (dates.length <= 4) return dates.join(", ");
  return `${dates.slice(0, 4).join(", ")} +${dates.length - 4}`;
}

export default function ReportsPage() {
  const initial = useMemo(defaultRange, []);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [format, setFormat] = useState<ReportExportFormat>("csv");
  const [report, setReport] = useState<SongUsageReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const result = await api.songUsageReport(from, to);
      setReport(result);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not build the report");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="reports-page">
      <section className="panel report-controls">
        <div className="panel-heading">
          <div>
            <h2>Song usage</h2>
            <p className="muted">
              Frequencies for songs added to set lists between two dates. Archived set lists are
              included.
            </p>
          </div>
          {loading && <span className="muted">Analysing…</span>}
        </div>
        <div className="report-filters">
          <label>
            From
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <button
            className="button primary"
            onClick={() => void load()}
            disabled={loading || !from || !to}
            title="Analyse set lists in this date range"
          >
            Run report
          </button>
          <label className="report-export-format">
            Export
            <select
              value={format}
              onChange={(event) => setFormat(event.target.value as ReportExportFormat)}
              title="Choose the report export format"
            >
              {REPORT_EXPORT_FORMATS.map((entry) => (
                <option key={entry} value={entry}>
                  {entry.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <a
            className={`button ${report ? "" : "disabled"}`}
            href={report ? api.reportExportUrl(from, to, format) : undefined}
            aria-disabled={!report}
            onClick={(event) => {
              if (!report) event.preventDefault();
            }}
            title="Download this report in the selected format"
          >
            Download
          </a>
        </div>
        {error && <p className="form-error">{error}</p>}
      </section>

      {report && (
        <>
          <section className="report-summary">
            <article className="report-stat">
              <strong>{report.services}</strong>
              <span>Set lists</span>
            </article>
            <article className="report-stat">
              <strong>{report.archivedServices}</strong>
              <span>Archived set lists</span>
            </article>
            <article className="report-stat">
              <strong>{report.songs}</strong>
              <span>Different songs</span>
            </article>
            <article className="report-stat">
              <strong>{report.totalUses}</strong>
              <span>Song uses</span>
            </article>
          </section>

          <section className="panel report-results">
            <div className="panel-heading">
              <div>
                <h3>
                  {report.from} to {report.to}
                </h3>
                <p className="muted">
                  Sorted by frequency. “Uses” counts every song-item occurrence; “Services” counts
                  distinct set lists.
                </p>
              </div>
              <span className="muted">{report.rows.length} rows</span>
            </div>
            <div className="report-table-wrap">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>Song</th>
                    <th>Author</th>
                    <th>Uses</th>
                    <th>Services</th>
                    <th>Archived</th>
                    <th>First used</th>
                    <th>Last used</th>
                    <th>Dates</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => (
                    <tr key={row.songId}>
                      <td>
                        <strong>{row.title}</strong>
                        {row.ccli && <span className="muted"> · CCLI {row.ccli}</span>}
                      </td>
                      <td>{row.author || "—"}</td>
                      <td className="report-number">{row.uses}</td>
                      <td className="report-number">{row.services}</td>
                      <td className="report-number">{row.archivedServices}</td>
                      <td>{row.firstUsed}</td>
                      <td>{row.lastUsed}</td>
                      <td>
                        <span
                          title={row.dates
                            .map(
                              (entry) =>
                                `${entry.date} — ${entry.setlistName}${
                                  entry.archived ? " (archived)" : ""
                                }`,
                            )
                            .join("\n")}
                        >
                          {compactDates(row)}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {!report.rows.length && (
                    <tr>
                      <td colSpan={8} className="muted">
                        No songs were used in this date range.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
