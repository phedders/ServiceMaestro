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
  return output.friendlyName.trim();
}

function displaySelectorLogo(logoUrl: string | null | undefined, token?: string | null): string {
  const raw = logoUrl?.trim();
  if (!raw) return "/display/icon.svg";
  let logo = raw;
  if (raw.startsWith("/branding/logo")) {
    logo = `/display/branding/logo${raw.slice("/branding/logo".length)}`;
  }
  if (token && logo.startsWith("/display/branding/logo")) {
    logo += `${logo.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
  }
  return logo;
}

/**
 * A standalone display page for choosing an output. It intentionally has no
 * socket or live state; choosing an option navigates to the normal output.
 */
export function outputSelectorDocument(
  outputs: DisplayOutputEntry[],
  token?: string | null,
  navBackground?: string | null,
  logoUrl?: string | null,
): string {
  const background = /^#[0-9a-f]{6}$/i.test(navBackground?.trim() ?? "")
    ? navBackground!.trim()
    : "#05080d";
  const logo = displaySelectorLogo(logoUrl, token);
  const enabled = outputs
    .filter(
      (output) => output.enabled && output.showIn.outputsMenu && displayName(output),
    )
    .sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const buttons = enabled
    .map((output) => {
      const params = new URLSearchParams();
      if (token) params.set("token", token);
      const href = `/display/${encodeURIComponent(output.id)}${
        params.size ? `?${params.toString()}` : ""
      }`;
      const description = output.description.trim();
      return `<a class="output-button" href="${escapeHtml(href)}"${
        description ? ` title="${escapeHtml(description)}"` : ""
      }>${escapeHtml(displayName(output))}</a>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <title>Service Maestro — Choose a display type</title>
    <link rel="icon" type="image/svg+xml" href="/display/icon.svg" />
    <style>
      :root {
        color-scheme: dark;
        font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
        background: ${background};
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
          ${background};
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
      .chooser-header {
        display: flex;
        align-items: center;
        gap: 14px;
      }
      .chooser-logo {
        flex: 0 0 auto;
        width: 52px;
        height: 52px;
        object-fit: contain;
        border-radius: 12px;
      }
      h1 { margin: 0; font-size: clamp(1.3rem, 3vw, 1.8rem); }
      p { margin: 0; color: #93a4ba; line-height: 1.5; }
      .output-buttons {
        display: grid;
        gap: 10px;
      }
      .output-button {
        display: block;
        padding: 14px 18px;
        border: 1px solid #304156;
        border-radius: 12px;
        background: #101a26;
        color: #f2f7ff;
        font: inherit;
        font-size: 1.08rem;
        font-weight: 650;
        text-align: center;
        text-decoration: none;
        transition: background 120ms ease, border-color 120ms ease, transform 80ms ease;
      }
      .output-button:hover,
      .output-button:focus-visible {
        border-color: #4cc2ff;
        background: rgba(76, 194, 255, 0.14);
      }
      .output-button:focus-visible { outline: 2px solid #4cc2ff; outline-offset: 2px; }
      .output-button:active { transform: translateY(1px); }
      .hint { font-size: 0.78rem; }
      .empty { color: #fbbf24; }
    </style>
  </head>
  <body>
    <main>
      <header class="chooser-header">
        <img class="chooser-logo" src="${escapeHtml(logo)}" alt="" />
        <div>
          <h1>Choose a display type</h1>
          <p>Select what you want this screen to show.</p>
        </div>
      </header>
      ${
        enabled.length
          ? `<div class="output-buttons">${buttons}</div>`
          : '<p class="empty">No enabled display types are configured.</p>'
      }
      <p class="hint">Choose a display type to open it. Nothing is saved.</p>
    </main>
  </body>
</html>`;
}
