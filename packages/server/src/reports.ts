import { strToU8, zipSync } from "fflate";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type {
  ReportExportFormat,
  SongHistory,
  SongUsageReport,
  SongUsageRow,
} from "@sm/shared";
import { db } from "./db.js";

interface UsageItemRow {
  setlist_id: string;
  setlist_name: string;
  service_date: string;
  archived_at: string | null;
  song_id: string;
  position: number;
  title: string;
  author: string | null;
  ccli: string | null;
}

interface HistoryRow {
  setlist_id: string;
  setlist_name: string;
  service_date: string;
  archived_at: string | null;
  position: number;
}

const REPORT_HEADERS = [
  "Song",
  "Author",
  "CCLI",
  "Uses",
  "Services",
  "Archived services",
  "First used",
  "Last used",
  "Dates",
];

function usageItems(from: string, to: string): UsageItemRow[] {
  return db
    .prepare(
      `SELECT sl.id AS setlist_id, sl.name AS setlist_name, sl.service_date,
              sl.archived_at, si.song_id, si.position,
              s.title, s.author, s.ccli
         FROM setlist_items si
         JOIN setlists sl ON sl.id = si.setlist_id
         JOIN songs s ON s.id = si.song_id
        WHERE si.kind = 'song' AND si.song_id IS NOT NULL
          AND sl.service_date >= ? AND sl.service_date <= ?
        ORDER BY sl.service_date ASC, si.position ASC, s.title COLLATE NOCASE ASC`,
    )
    .all(from, to) as UsageItemRow[];
}

export function songUsageReport(from: string, to: string): SongUsageReport {
  const rows = usageItems(from, to);
  const bySong = new Map<
    string,
    SongUsageRow & { setlistIds: Set<string>; archivedSetlistIds: Set<string> }
  >();
  const allSetlists = new Set<string>();
  const archivedSetlists = new Set<string>();

  for (const row of rows) {
    allSetlists.add(row.setlist_id);
    if (row.archived_at) archivedSetlists.add(row.setlist_id);
    let entry = bySong.get(row.song_id);
    if (!entry) {
      entry = {
        songId: row.song_id,
        title: row.title,
        author: row.author,
        ccli: row.ccli,
        uses: 0,
        services: 0,
        archivedServices: 0,
        firstUsed: row.service_date,
        lastUsed: row.service_date,
        dates: [],
        setlistIds: new Set(),
        archivedSetlistIds: new Set(),
      };
      bySong.set(row.song_id, entry);
    }
    entry.uses += 1;
    entry.firstUsed = entry.firstUsed < row.service_date ? entry.firstUsed : row.service_date;
    entry.lastUsed = entry.lastUsed > row.service_date ? entry.lastUsed : row.service_date;
    if (!entry.setlistIds.has(row.setlist_id)) {
      entry.setlistIds.add(row.setlist_id);
      entry.services += 1;
      entry.dates.push({
        date: row.service_date,
        setlistId: row.setlist_id,
        setlistName: row.setlist_name,
        archived: Boolean(row.archived_at),
      });
    }
    if (row.archived_at && !entry.archivedSetlistIds.has(row.setlist_id)) {
      entry.archivedSetlistIds.add(row.setlist_id);
      entry.archivedServices += 1;
    }
  }

  const songs = [...bySong.values()]
    .map(({ setlistIds: _setlistIds, archivedSetlistIds: _archived, ...entry }) => entry)
    .sort((a, b) => b.uses - a.uses || a.title.localeCompare(b.title, "en", { sensitivity: "base" }));

  return {
    from,
    to,
    generatedAt: new Date().toISOString(),
    services: allSetlists.size,
    archivedServices: archivedSetlists.size,
    songs: songs.length,
    totalUses: songs.reduce((total, song) => total + song.uses, 0),
    rows: songs,
  };
}

export function songHistory(songId: string): SongHistory | null {
  const song = db.prepare("SELECT id, title FROM songs WHERE id = ?").get(songId) as
    | { id: string; title: string }
    | undefined;
  if (!song) return null;
  const entries = db
    .prepare(
      `SELECT sl.id AS setlist_id, sl.name AS setlist_name, sl.service_date,
              sl.archived_at, MIN(si.position) AS position
         FROM setlist_items si
         JOIN setlists sl ON sl.id = si.setlist_id
        WHERE si.song_id = ? AND si.kind = 'song'
        GROUP BY sl.id
        ORDER BY sl.service_date DESC, position DESC`,
    )
    .all(songId) as HistoryRow[];
  return {
    songId,
    title: song.title,
    entries: entries.map((entry) => ({
      setlistId: entry.setlist_id,
      setlistName: entry.setlist_name,
      serviceDate: entry.service_date,
      archived: Boolean(entry.archived_at),
      position: entry.position,
    })),
  };
}

function csvCell(value: string | number | null): string {
  const text = value == null ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function reportTable(report: SongUsageReport): Array<Array<string | number>> {
  return [
    REPORT_HEADERS,
    ...report.rows.map((row) => [
      row.title,
      row.author ?? "",
      row.ccli ?? "",
      row.uses,
      row.services,
      row.archivedServices,
      row.firstUsed,
      row.lastUsed,
      row.dates.map((date) => `${date.date}${date.archived ? " (archived)" : ""}`).join(" "),
    ]),
  ];
}

function csvExport(report: SongUsageReport): string {
  return `${reportTable(report)
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n")}\r\n`;
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function htmlEscape(value: string): string {
  return xmlEscape(value);
}

function odfCell(value: string | number | null, numeric = false): string {
  if (numeric && typeof value === "number") {
    return `<table:table-cell office:value-type="float" office:value="${value}"><text:p>${value}</text:p></table:table-cell>`;
  }
  const text = value == null ? "" : String(value);
  return `<table:table-cell office:value-type="string"><text:p>${xmlEscape(text)}</text:p></table:table-cell>`;
}

function odfRows(report: SongUsageReport): string {
  const rows: string[] = [];
  rows.push(
    `<table:table-row>${odfCell(`Song usage report: ${report.from} to ${report.to}`)}</table:table-row>`,
  );
  rows.push(
    `<table:table-row>${odfCell(
      `${report.services} services · ${report.songs} songs · ${report.totalUses} uses`,
    )}</table:table-row>`,
  );
  rows.push("<table:table-row/>");
  rows.push(
    `<table:table-row>${REPORT_HEADERS.map((header) => odfCell(header)).join("")}</table:table-row>`,
  );
  for (const row of report.rows) {
    rows.push(
      `<table:table-row>${[
        odfCell(row.title),
        odfCell(row.author),
        odfCell(row.ccli),
        odfCell(row.uses, true),
        odfCell(row.services, true),
        odfCell(row.archivedServices, true),
        odfCell(row.firstUsed),
        odfCell(row.lastUsed),
        odfCell(
          row.dates.map((date) => `${date.date}${date.archived ? " (archived)" : ""}`).join(" "),
        ),
      ].join("")}</table:table-row>`,
    );
  }
  return rows.join("");
}

function odfPackage(
  mediaType: string,
  contentXml: string,
  stylesXml: string,
  title: string,
): Buffer {
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">
<manifest:file-entry manifest:full-path="/" manifest:media-type="${mediaType}"/>
<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>
<manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/>
</manifest:manifest>`;
  const meta = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" office:version="1.2">
<office:meta><dc:title>${xmlEscape(title)}</dc:title></office:meta>
</office:document-meta>`;
  return Buffer.from(
    zipSync({
      mimetype: [strToU8(mediaType), { level: 0 }],
      "content.xml": strToU8(contentXml),
      "styles.xml": strToU8(stylesXml),
      "meta.xml": strToU8(meta),
      "META-INF/manifest.xml": strToU8(manifest),
    }),
  );
}

function odsExport(report: SongUsageReport): Buffer {
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
<office:body><office:spreadsheet><table:table table:name="Song usage">
<table:table-column table:number-columns-repeated="9"/>
${odfRows(report)}
</table:table></office:spreadsheet></office:body>
</office:document-content>`;
  const styles = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"><office:styles/><office:automatic-styles/><office:master-styles/></office:document-styles>`;
  return odfPackage(
    "application/vnd.oasis.opendocument.spreadsheet",
    content,
    styles,
    `Song usage ${report.from} to ${report.to}`,
  );
}

function odtExport(report: SongUsageReport): Buffer {
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2">
<office:body><office:text>
<text:h text:outline-level="1">Song usage report</text:h>
<text:p>${xmlEscape(report.from)} to ${xmlEscape(report.to)} · ${report.services} services · ${report.songs} songs · ${report.totalUses} uses</text:p>
<table:table table:name="Song usage">
<table:table-column table:number-columns-repeated="9"/>
${odfRows(report)}
</table:table>
</office:text></office:body>
</office:document-content>`;
  const styles = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"><office:styles/><office:automatic-styles/><office:master-styles/></office:document-styles>`;
  return odfPackage(
    "application/vnd.oasis.opendocument.text",
    content,
    styles,
    `Song usage ${report.from} to ${report.to}`,
  );
}

function docExport(report: SongUsageReport): Buffer {
  const rows = report.rows
    .map(
      (row) => `<tr>
<td>${htmlEscape(row.title)}</td>
<td>${htmlEscape(row.author ?? "")}</td>
<td>${htmlEscape(row.ccli ?? "")}</td>
<td>${row.uses}</td>
<td>${row.services}</td>
<td>${row.archivedServices}</td>
<td>${row.firstUsed}</td>
<td>${row.lastUsed}</td>
<td>${htmlEscape(
        row.dates.map((date) => `${date.date}${date.archived ? " (archived)" : ""}`).join(" "),
      )}</td>
</tr>`,
    )
    .join("");
  return Buffer.from(`<!doctype html>
<html><head><meta charset="utf-8"><title>Song usage ${htmlEscape(report.from)} to ${htmlEscape(report.to)}</title>
<style>body{font-family:Arial,sans-serif;font-size:10pt;color:#222}h1{font-size:18pt}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:4px;text-align:left;vertical-align:top}th{background:#eee}</style>
</head><body>
<h1>Song usage report</h1>
<p>${htmlEscape(report.from)} to ${htmlEscape(report.to)} · ${report.services} services · ${report.songs} songs · ${report.totalUses} uses</p>
<table><thead><tr>${REPORT_HEADERS.map((header) => `<th>${htmlEscape(header)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
</body></html>`);
}

function wrapText(text: string, font: { widthOfTextAtSize: (text: string, size: number) => number }, size: number, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function pdfExport(report: SongUsageReport): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pageWidth = 841.89;
  const pageHeight = 595.28;
  const margin = 36;
  const columns = [
    { label: "Song", x: margin, width: 230 },
    { label: "Author", x: 274, width: 150 },
    { label: "Uses", x: 438, width: 42 },
    { label: "Services", x: 486, width: 56 },
    { label: "Archived", x: 548, width: 58 },
    { label: "First used", x: 612, width: 76 },
    { label: "Last used", x: 694, width: 76 },
  ];
  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin - 18;
  const drawHeader = () => {
    page.drawText("Song usage report", {
      x: margin,
      y,
      size: 18,
      font: bold,
      color: rgb(0.05, 0.08, 0.12),
    });
    y -= 18;
    page.drawText(`${report.from} to ${report.to} · ${report.services} services · ${report.songs} songs · ${report.totalUses} uses`, {
      x: margin,
      y,
      size: 9,
      font,
      color: rgb(0.3, 0.35, 0.4),
    });
    y -= 22;
    page.drawLine({
      start: { x: margin, y },
      end: { x: pageWidth - margin, y },
      thickness: 0.8,
      color: rgb(0.4, 0.45, 0.5),
    });
    y -= 14;
    for (const column of columns) {
      page.drawText(column.label, {
        x: column.x,
        y,
        size: 8,
        font: bold,
        color: rgb(0.2, 0.25, 0.3),
      });
    }
    y -= 5;
    page.drawLine({
      start: { x: margin, y },
      end: { x: pageWidth - margin, y },
      thickness: 0.5,
      color: rgb(0.55, 0.6, 0.65),
    });
    y -= 12;
  };
  drawHeader();

  for (const row of report.rows) {
    const songLines = wrapText(row.title, font, 8.5, columns[0].width);
    const authorLines = wrapText(row.author ?? "", font, 8, columns[1].width);
    const height = Math.max(songLines.length, authorLines.length, 1) * 10 + 5;
    if (y - height < margin) {
      page = pdf.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
      drawHeader();
    }
    songLines.forEach((line, index) => {
      page.drawText(line, {
        x: columns[0].x,
        y: y - index * 10,
        size: 8.5,
        font,
        color: rgb(0.1, 0.12, 0.15),
      });
    });
    authorLines.forEach((line, index) => {
      page.drawText(line, {
        x: columns[1].x,
        y: y - index * 10,
        size: 8,
        font,
        color: rgb(0.3, 0.35, 0.4),
      });
    });
    const values = [
      String(row.uses),
      String(row.services),
      String(row.archivedServices),
      row.firstUsed,
      row.lastUsed,
    ];
    values.forEach((value, index) => {
      page.drawText(value, {
        x: columns[index + 2].x,
        y,
        size: 8,
        font,
        color: rgb(0.15, 0.18, 0.22),
      });
    });
    y -= height;
    page.drawLine({
      start: { x: margin, y: y + 3 },
      end: { x: pageWidth - margin, y: y + 3 },
      thickness: 0.3,
      color: rgb(0.82, 0.85, 0.88),
    });
  }
  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

export interface ReportExport {
  buffer: Buffer;
  filename: string;
  contentType: string;
}

export async function reportExport(
  report: SongUsageReport,
  format: ReportExportFormat,
): Promise<ReportExport> {
  const base = `song-usage-${report.from}-to-${report.to}`;
  switch (format) {
    case "csv":
      return {
        buffer: Buffer.from(csvExport(report), "utf8"),
        filename: `${base}.csv`,
        contentType: "text/csv; charset=utf-8",
      };
    case "ods":
      return {
        buffer: odsExport(report),
        filename: `${base}.ods`,
        contentType: "application/vnd.oasis.opendocument.spreadsheet",
      };
    case "odt":
      return {
        buffer: odtExport(report),
        filename: `${base}.odt`,
        contentType: "application/vnd.oasis.opendocument.text",
      };
    case "doc":
      return {
        buffer: docExport(report),
        filename: `${base}.doc`,
        contentType: "application/msword",
      };
    case "pdf":
      return {
        buffer: await pdfExport(report),
        filename: `${base}.pdf`,
        contentType: "application/pdf",
      };
  }
}
