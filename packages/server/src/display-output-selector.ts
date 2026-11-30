import type { DisplayOutputEntry } from "@sm/shared";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function displayName(output: DisplayOutputEntry): string {
  return output.friendlyName.trim() || output.label;
}

/**
 * A standalone display page for choosing an output. It intentionally has no
 * socket or live state; choosing an option navigates to the normal output.
 */
export function outputSelectorDocument(
  outputs: DisplayOutputEntry[],
  token?: string | null,
): string {
  const enabled = outputs
    .filter((output) => output.enabled)
    .sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const options = enabled
    .map((output) => {
      const params = new URLSearchParams();
      if (token) params.set("token", token);
      const href = `/display/${encodeURIComponent(output.id)}${
        params.size ? `?${params.toString()}` : ""
      }`;
      const description = output.description.trim();
      return `<option value="${escapeHtml(href)}"${
        description ? ` title="${escapeHtml(description)}"` : ""
      }>${escapeHtml(displayName(output))}</option>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <title>Service Maestro — Choose output</title>
    <link rel="icon" type="image/svg+xml" href="/display/icon.svg" />
    <style>
      :root {
        color-scheme: dark;
        font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
        background: #05080d;
        color: #e7eef8;
      }
      * { box-sizing: border-box; }
      html, body { min-height: 100%; margin: 0; }
      body {
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
        background:
          radial-gradient(circle at 50% 20%, rgba(76, 194, 255, 0.12), transparent 55%),
          #05080d;
      }
      main {
        width: min(560px, 100%);
        display: grid;
        gap: 14px;
        padding: 28px;
        border: 1px solid rgba(148, 163, 184, 0.25);
        border-radius: 18px;
        background: rgba(13, 20, 30, 0.92);
        box-shadow: 0 24px 70px rgba(0, 0, 0, 0.45);
      }
      h1 { margin: 0; font-size: clamp(1.3rem, 3vw, 1.8rem); }
      p { margin: 0; color: #93a4ba; line-height: 1.5; }
      label { display: grid; gap: 8px; color: #b8c7da; font-size: 0.84rem; }
      select {
        width: 100%;
        padding: 16px 18px;
        border: 1px solid #304156;
        border-radius: 12px;
        background: #101a26;
        color: #f2f7ff;
        font: inherit;
        font-size: 1.12rem;
      }
      select:focus { outline: 2px solid #4cc2ff; outline-offset: 2px; }
      .hint { font-size: 0.78rem; }
      .empty { color: #fbbf24; }
    </style>
  </head>
  <body>
    <main>
      <div>
        <h1>Choose an output</h1>
        <p>Select the screen or view you want this display to show.</p>
      </div>
      ${
        enabled.length
          ? `<label>
        Output
        <select id="sm-output-select" autofocus>
          <option value="">Choose an output…</option>
          ${options}
        </select>
      </label>`
          : '<p class="empty">No enabled outputs are configured.</p>'
      }
      <p class="hint">The selection opens immediately and is not saved.</p>
    </main>
    <script>
      const select = document.getElementById("sm-output-select");
      if (select) {
        select.addEventListener("change", () => {
          if (select.value) window.location.assign(select.value);
        });
      }
    </script>
  </body>
</html>`;
}
