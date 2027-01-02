(() => {
  const target = document.body.dataset.target || "main";
  const outputId = document.body.dataset.output || target;
  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "dev-output";
  const previewMuted = params.get("mute") === "1";
  const root = document.getElementById("sm-root");
  const backgroundLayer = document.createElement("div");
  backgroundLayer.id = "sm-background-layer";
  document.body.prepend(backgroundLayer);
  const stingerLayer = document.createElement("div");
  stingerLayer.id = "sm-stinger-layer";
  document.body.appendChild(stingerLayer);
  const clockLayer = document.createElement("div");
  clockLayer.id = "sm-clock-layer";
  document.body.appendChild(clockLayer);
  const watermarkLayer = document.createElement("div");
  watermarkLayer.id = "sm-watermark-layer";
  document.body.appendChild(watermarkLayer);
  const fileLayer = document.createElement("div");
  fileLayer.id = "sm-file-layer";
  document.body.appendChild(fileLayer);
  const backingLayer = document.createElement("div");
  backingLayer.id = "sm-backing-layer";
  document.body.appendChild(backingLayer);
  const style = document.createElement("style");
  style.id = "sm-template-style";
  document.head.appendChild(style);

  const socket = window.io({
    path: "/display/socket.ro.io",
    auth: { outputToken: token },
    reconnection: true,
    reconnectionDelay: 800,
    reconnectionDelayMax: 4000,
  });

  let fadeMs = 240;
  let fadeMode = target === "main" ? "text" : "template";
  const HEARTBEAT_TIMEOUT_MS = 45_000;
  const HEARTBEAT_CHECK_MS = 5_000;
  let lastHeartbeat = Date.now();
  let heartbeatReconnectAttempted = false;
  let lastHtml = "";
  let lastCss = null;
  let fileModeActive = false;
  let currentFileKey = "";
  let lastBackground = "";
  let fadeTimer = null;
  let clockSettings = null;
  let clockMode = "";
  let clockTimer = null;
  let watermarkKey = "";
  let lastVideoSeekToken = 0;
  let lastReportedVideoPath = "";
  let lastReportedBackingPath = "";

  // A video can be referenced before Syncthing has finished delivering it.
  // Retry failed media elements with a fresh URL so the output recovers without
  // restarting Service Maestro or reloading the display.
  const videoRetryStates = new WeakMap();
  function retryVideoElement(video) {
    if (!video.isConnected) return;
    if (!video.matches(".slide-video video, .sm-bg-video")) return;
    const state = videoRetryStates.get(video) ?? { attempts: 0, timer: null };
    if (state.timer || state.attempts >= 60) return;
    state.attempts += 1;
    const delay = Math.min(30_000, 2_000 * Math.pow(1.5, Math.min(state.attempts, 8)));
    state.timer = window.setTimeout(() => {
      state.timer = null;
      if (!video.isConnected) {
        videoRetryStates.delete(video);
        return;
      }
      const raw = video.getAttribute("src");
      if (!raw) return;
      const shouldResume = video.autoplay || !video.paused;
      try {
        const url = new URL(raw, window.location.href);
        url.searchParams.set("retry", String(Date.now()));
        video.src = url.toString();
        video.load();
        if (shouldResume) video.play().catch(() => undefined);
      } catch {
        // Ignore malformed URLs; the next live snapshot can replace them.
      }
    }, delay);
    videoRetryStates.set(video, state);
  }
  document.addEventListener(
    "error",
    (event) => {
      if (event.target instanceof HTMLVideoElement) retryVideoElement(event.target);
    },
    true,
  );
  document.addEventListener(
    "loadeddata",
    (event) => {
      if (!(event.target instanceof HTMLVideoElement)) return;
      const state = videoRetryStates.get(event.target);
      if (state?.timer) clearTimeout(state.timer);
      videoRetryStates.delete(event.target);
    },
    true,
  );

  document.addEventListener("load", applyRotations, true);
  document.addEventListener("loadedmetadata", applyRotations, true);
  window.addEventListener("resize", applyRotations);

  window.setInterval(() => {
    const video = document.querySelector(".slide-video video");
    if (!video) {
      if (lastReportedVideoPath) {
        lastReportedVideoPath = "";
        socket.emit("video:status", null);
      }
    } else {
      try {
        const url = new URL(video.currentSrc || video.src, window.location.href);
        const path = url.searchParams.get("path") || "";
        if (path) {
          lastReportedVideoPath = path;
          socket.emit("video:status", {
            outputId,
            path,
            currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
            duration: Number.isFinite(video.duration) ? video.duration : 0,
            playing: !video.paused && !video.ended,
          });
        }
      } catch {
        // Ignore malformed or not-yet-loaded video URLs.
      }
    }
    reportBackingStatus();
  }, 1000);

  const OUTPUT_CSS = `
body[data-target="main"] { --sm-output-base-font-size: clamp(2.2rem, 4.4vw, 5.5rem); }
body[data-target="two_thirds"] { --sm-output-base-font-size: clamp(2rem, 4vw, 5.2rem); }
body[data-target="full"] { --sm-output-base-font-size: clamp(2.8rem, 5.4vw, 6.6rem); }
body[data-target="stage"] { --sm-output-base-font-size: clamp(1.6rem, 2.9vw, 3.6rem); }
body[data-target="chords"] { --sm-output-base-font-size: clamp(1.7rem, 3.4vw, 4.4rem); }
body.sm-font-unit-vmin[data-target="main"] { --sm-output-base-font-size: 7.8vmin; }
body.sm-font-unit-vmin[data-target="two_thirds"] { --sm-output-base-font-size: 7.1vmin; }
body.sm-font-unit-vmin[data-target="full"] { --sm-output-base-font-size: 9.6vmin; }
body.sm-font-unit-vmin[data-target="stage"] { --sm-output-base-font-size: 5.2vmin; }
body.sm-font-unit-vmin[data-target="chords"] { --sm-output-base-font-size: 6vmin; }

body.sm-output-configured {
  background: var(--sm-output-bg, #000000);
}
body.sm-output-configured .sm-template {
  padding: var(--sm-output-padding-top, 4vh) var(--sm-output-padding-x, 6vw) var(--sm-output-padding-bottom, 4vh);
  align-items: var(--sm-output-align-items, center);
  justify-content: var(--sm-output-justify, center);
  text-align: var(--sm-output-text-align, center);
}
body.sm-output-configured .sm-content {
  max-width: var(--sm-output-max-width, 100%);
  max-height: var(--sm-output-max-height, 100%);
  font-size: calc(var(--sm-output-base-font-size, 4vw) * var(--sm-output-text-scale, 1));
  color: var(--sm-output-text-color, #ffffff);
  font-family: var(--sm-output-font-family, inherit);
  font-weight: var(--sm-output-font-weight, inherit);
  line-height: var(--sm-output-line-height, 1.18);
}
body.sm-output-configured .sm-footer,
body.sm-output-configured .sm-meta {
  max-width: var(--sm-output-max-width, 100%);
}
body.sm-output-configured .sm-meta {
  display: var(--sm-output-meta-display, block);
  font-weight: var(--sm-output-meta-font-weight, inherit);
}
body.sm-output-configured .sm-footer {
  display: var(--sm-output-footer-display, block);
  font-weight: var(--sm-output-footer-font-weight, inherit);
}
body.sm-output-configured .sm-content .chord {
  display: var(--sm-output-chord-display, none);
}
body.sm-output-configured .sm-content .section-label {
  display: var(--sm-output-section-display, none);
}
body.sm-output-configured .sm-content .lyric-split {
  display: var(--sm-output-split-display, none);
}
body.sm-output-configured .sm-lowerthird-panel {
  max-width: var(--sm-output-panel-max-width, 100%);
  max-height: var(--sm-output-panel-max-height, 100%);
  padding: var(--sm-output-panel-padding, 20px 28px);
  border-radius: var(--sm-output-panel-radius, 18px);
  background: var(--sm-output-panel-bg, rgba(6, 10, 16, 0.8));
  border: var(--sm-output-panel-border, 1px solid rgba(255, 255, 255, 0.3));
}
body.sm-output-configured.output-panel-off .sm-lowerthird-panel {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
body.sm-output-configured .sm-content .slide-image,
body.sm-output-configured .sm-content .slide-image.fit-actual,
body.sm-output-configured .sm-content .slide-image.fit-crop,
body.sm-output-configured .sm-content .slide-image.fit-stretch,
body.sm-output-configured .sm-content .slide-video {
  height: var(--sm-output-image-max-height, 78vh);
  max-height: var(--sm-output-image-max-height, 78vh);
  padding: var(--sm-output-image-padding, 0);
}
body.sm-output-configured .sm-content .slide-image img,
body.sm-output-configured .sm-content .slide-video video {
  max-height: 100%;
}
body[data-target="full"].sm-output-configured .sm-content .slide-image,
body[data-target="full"].sm-output-configured .sm-content .slide-image.fit-actual,
body[data-target="full"].sm-output-configured .sm-content .slide-image.fit-crop,
body[data-target="full"].sm-output-configured .sm-content .slide-image.fit-stretch,
body[data-target="full"].sm-output-configured .sm-content .slide-video {
  height: var(--sm-output-image-max-height, 100vh);
  max-height: var(--sm-output-image-max-height, 100vh);
}
body.sm-output-configured .sm-template,
body.sm-output-configured .sm-lowerthird-panel .sm-content,
body.sm-output-configured .sm-lowerthird-panel .sm-footer {
  transition-duration: var(--sm-output-fade-ms, 240ms);
}
body.sm-output-configured.mode-image .sm-template,
body.sm-output-configured.mode-video .sm-template {
  padding: 0;
}
body.sm-output-configured.mode-image .sm-lowerthird-panel,
body.sm-output-configured.mode-video .sm-lowerthird-panel {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}
body.sm-output-configured.mode-image .sm-footer,
body.sm-output-configured.mode-video .sm-footer {
  display: none;
}

#sm-clock-layer {
  position: fixed;
  inset: 0;
  z-index: 0;
  display: none;
  pointer-events: none;
}
#sm-clock-layer.visible {
  display: block;
}
.sm-clock {
  position: absolute;
  font-size: var(--sm-clock-size, 8vw);
  font-family: var(--sm-clock-font, inherit);
  color: var(--sm-clock-color, #ffffff);
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  text-shadow: var(--sm-clock-shadow, none);
}
#sm-clock-layer[data-position="top-left"] .sm-clock { top: 4vh; left: 4vw; }
#sm-clock-layer[data-position="top-center"] .sm-clock { top: 4vh; left: 50%; transform: translateX(-50%); }
#sm-clock-layer[data-position="top-right"] .sm-clock { top: 4vh; right: 4vw; }
#sm-clock-layer[data-position="center-left"] .sm-clock { top: 50%; left: 4vw; transform: translateY(-50%); }
#sm-clock-layer[data-position="center"] .sm-clock { top: 50%; left: 50%; transform: translate(-50%, -50%); }
#sm-clock-layer[data-position="center-right"] .sm-clock { top: 50%; right: 4vw; transform: translateY(-50%); }
#sm-clock-layer[data-position="bottom-left"] .sm-clock { bottom: 4vh; left: 4vw; }
#sm-clock-layer[data-position="bottom-center"] .sm-clock { bottom: 4vh; left: 50%; transform: translateX(-50%); }
#sm-clock-layer[data-position="bottom-right"] .sm-clock { bottom: 4vh; right: 4vw; }
.sm-clock-analog {
  width: 1em;
  height: 1em;
  text-shadow: none;
  filter: var(--sm-clock-filter, none);
}
.sm-clock-face {
  position: absolute;
  inset: 0;
  border: 0.055em solid currentColor;
  border-radius: 50%;
}
.sm-clock-face::before {
  content: "";
  position: absolute;
  inset: 0.075em;
  border-radius: 50%;
  background: repeating-conic-gradient(from -0.5deg, currentColor 0 1.1deg, transparent 1.1deg 30deg);
  -webkit-mask: radial-gradient(circle, transparent 0 84%, #000 85%);
  mask: radial-gradient(circle, transparent 0 84%, #000 85%);
  opacity: 0.55;
}
.sm-clock-hand {
  position: absolute;
  left: 50%;
  bottom: 50%;
  transform-origin: 50% 100%;
  border-radius: 99px;
  background: currentColor;
}
.sm-clock-hour { width: 0.055em; height: 0.28em; margin-left: -0.0275em; }
.sm-clock-minute { width: 0.04em; height: 0.4em; margin-left: -0.02em; }
.sm-clock-second { width: 0.018em; height: 0.44em; margin-left: -0.009em; }
.sm-clock-analog:not(.with-seconds) .sm-clock-second { display: none; }
.sm-clock-center {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 0.075em;
  height: 0.075em;
  margin: -0.0375em 0 0 -0.0375em;
  border-radius: 50%;
  background: currentColor;
}

#sm-watermark-layer {
  position: fixed;
  inset: 0;
  z-index: 2;
  display: none;
  pointer-events: none;
}
#sm-watermark-layer.visible {
  display: block;
}
.sm-watermark {
  position: absolute;
  width: var(--sm-watermark-size, 10vw);
  opacity: var(--sm-watermark-opacity, 0.7);
}
.sm-watermark img {
  display: block;
  width: 100%;
  height: auto;
}
.sm-watermark.halo img {
  filter: var(--sm-watermark-halo, none);
}
#sm-watermark-layer[data-position="top-left"] .sm-watermark { top: 3vh; left: 3vw; }
#sm-watermark-layer[data-position="top-center"] .sm-watermark { top: 3vh; left: 50%; transform: translateX(-50%); }
#sm-watermark-layer[data-position="top-right"] .sm-watermark { top: 3vh; right: 3vw; }
#sm-watermark-layer[data-position="center-left"] .sm-watermark { top: 50%; left: 3vw; transform: translateY(-50%); }
#sm-watermark-layer[data-position="center-right"] .sm-watermark { top: 50%; right: 3vw; transform: translateY(-50%); }
#sm-watermark-layer[data-position="bottom-left"] .sm-watermark { bottom: 3vh; left: 3vw; }
#sm-watermark-layer[data-position="bottom-center"] .sm-watermark { bottom: 3vh; left: 50%; transform: translateX(-50%); }
#sm-watermark-layer[data-position="bottom-right"] .sm-watermark { bottom: 3vh; right: 3vw; }
`;

  function hexRgb(value, fallback) {
    const match = String(value || "").match(/^#([0-9a-f]{6})$/i);
    if (!match) return fallback;
    const number = Number.parseInt(match[1], 16);
    return `${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255}`;
  }

  function applyOutputConfig(state) {
    const config = state.displayConfig || {};
    document.body.classList.toggle("sm-font-unit-vmin", config.fontSizeUnit === "vmin");
    const main = target === "main";
    const baseScale = main
      ? config.lowerThirdTextScale ?? config.textScale ?? 1
      : config.textScale ?? 1;
    const vars = document.documentElement.style;
    vars.setProperty("--sm-text-scale", String(baseScale));
    const configuredBackgroundOpacity = Number(
      state.background?.global ? config.backgroundOpacity : 1,
    );
    vars.setProperty(
      "--sm-background-opacity",
      String(
        Number.isFinite(configuredBackgroundOpacity)
          ? Math.min(1, Math.max(0, configuredBackgroundOpacity))
          : 1,
      ),
    );
    vars.setProperty("--sm-text-color", config.textColor || "#ffffff");
    vars.setProperty(
      "--sm-font-family",
      (main ? config.lowerThirdFontFamily || config.fontFamily : config.fontFamily) ||
        '"Clear Sans", "Segoe UI", system-ui, -apple-system, sans-serif',
    );
    vars.setProperty(
      "--sm-lowerthird-image-max-height",
      `${config.lowerThirdImageMaxHeightPercent ?? 30}vh`,
    );
    const lowerThirdPadding = `${config.lowerThirdImagePadding ?? 48}px`;
    vars.setProperty("--sm-lowerthird-padding", lowerThirdPadding);
    vars.setProperty("--sm-lowerthird-image-padding", lowerThirdPadding);

    const output = state.outputs && state.outputs[outputId];
    if (!output) {
      document.body.classList.remove(
        "sm-output-configured",
        "output-panel-off",
        "sm-output-scrollbars",
      );
      for (const property of [
        "--sm-output-bg",
        "--sm-output-text-scale",
        "--sm-output-text-color",
        "--sm-output-font-family",
        "--sm-output-font-weight",
        "--sm-output-meta-font-weight",
        "--sm-output-footer-font-weight",
        "--sm-output-line-height",
        "--sm-output-padding-x",
        "--sm-output-padding-top",
        "--sm-output-padding-bottom",
        "--sm-output-align-items",
        "--sm-output-justify",
        "--sm-output-text-align",
        "--sm-output-max-width",
        "--sm-output-max-height",
        "--sm-output-panel-bg",
        "--sm-output-panel-padding",
        "--sm-output-panel-radius",
        "--sm-output-panel-border",
        "--sm-output-panel-max-width",
        "--sm-output-panel-max-height",
        "--sm-output-image-max-height",
        "--sm-output-image-padding",
        "--sm-output-meta-display",
        "--sm-output-footer-display",
        "--sm-output-chord-display",
        "--sm-output-section-display",
        "--sm-output-split-display",
        "--sm-output-fade-ms",
      ]) {
        vars.removeProperty(property);
      }
      fadeMs = 240;
      fadeMode =
        target === "full"
          ? state.transition === "scroll"
            ? "scroll"
            : "template"
          : target === "main"
            ? "text"
            : "template";
      return;
    }

    const themes = Array.isArray(config.themes) ? config.themes : [];
    const theme =
      output.themeId && themes.find((entry) => entry.id === output.themeId);
    const themeScale = theme
      ? main
        ? theme.lowerThirdTextScale ?? theme.textScale ?? 1
        : theme.textScale ?? 1
      : null;
    const outputBaseScale = themeScale ?? baseScale;
    const themeFont = theme
      ? main
        ? theme.lowerThirdFontFamily || theme.fontFamily
        : theme.fontFamily
      : null;
    const themeColor = theme ? theme.textColor : null;
    const textScale = (output.text.scale ?? 1) * outputBaseScale;
    const fontFamily =
      output.text.fontFamily ||
      themeFont ||
      (main ? config.lowerThirdFontFamily || config.fontFamily : config.fontFamily) ||
      '"Clear Sans", "Segoe UI", system-ui, -apple-system, sans-serif';
    const imageMaxHeight =
      output.image.maxHeightPercent ??
      (main ? config.lowerThirdImageMaxHeightPercent ?? 30 : target === "full" ? 100 : 78);
    const imagePadding =
      output.image.padding ?? (main ? config.lowerThirdImagePadding ?? 48 : 0);
    const alignItems =
      output.layout.align === "left" ? "flex-start" : "center";
    const justifyContent =
      output.layout.verticalAlign === "start"
        ? "flex-start"
        : output.layout.verticalAlign === "end"
          ? "flex-end"
          : "center";

    document.body.classList.add("sm-output-configured");
    document.body.classList.toggle("output-panel-off", !output.panel.enabled);
    document.body.classList.toggle(
      "sm-output-scrollbars",
      output.content.pages === "upcoming" && output.content.showScrollbars,
    );
    document.body.classList.toggle("sm-video-hidden", output.video?.show === false);
    document.body.classList.toggle(
      "sm-video-title-visible",
      output.video?.showTitle === true,
    );
    vars.setProperty(
      "--sm-output-bg",
      `rgba(${hexRgb(output.background, "0, 0, 0")}, ${output.backgroundAlpha})`,
    );
    vars.setProperty("--sm-output-text-scale", String(textScale));
    vars.setProperty(
      "--sm-output-text-color",
      output.text.textColor || themeColor || config.textColor || "#ffffff",
    );
    vars.setProperty("--sm-output-font-family", fontFamily);
    vars.setProperty(
      "--sm-output-font-weight",
      output.text.weight != null ? String(output.text.weight) : "inherit",
    );
    vars.setProperty(
      "--sm-output-meta-font-weight",
      output.text.metaWeight != null ? String(output.text.metaWeight) : "inherit",
    );
    vars.setProperty(
      "--sm-output-footer-font-weight",
      output.text.footerWeight != null ? String(output.text.footerWeight) : "inherit",
    );
    vars.setProperty("--sm-output-line-height", String(output.text.lineHeight ?? 1.1));
    vars.setProperty("--sm-output-padding-x", `${output.layout.paddingX}vw`);
    vars.setProperty("--sm-output-padding-top", `${output.layout.paddingTop}vh`);
    vars.setProperty("--sm-output-padding-bottom", `${output.layout.paddingBottom}vh`);
    vars.setProperty("--sm-output-align-items", alignItems);
    vars.setProperty("--sm-output-justify", justifyContent);
    vars.setProperty("--sm-output-text-align", output.layout.textAlign);
    vars.setProperty("--sm-output-max-width", `${output.layout.maxWidthPercent}%`);
    vars.setProperty("--sm-output-max-height", `${output.layout.maxHeightPercent}%`);
    vars.setProperty(
      "--sm-output-panel-bg",
      `rgba(${hexRgb(output.panel.color, "6, 10, 16")}, ${output.panel.alpha})`,
    );
    vars.setProperty(
      "--sm-output-panel-padding",
      `${output.panel.paddingY}px ${output.panel.paddingX}px`,
    );
    vars.setProperty("--sm-output-panel-radius", `${output.panel.radius}px`);
    vars.setProperty(
      "--sm-output-panel-border",
      output.panel.border ? "1px solid rgba(255, 255, 255, 0.3)" : "0",
    );
    vars.setProperty("--sm-output-panel-max-width", `${output.panel.maxWidthPercent}%`);
    vars.setProperty("--sm-output-panel-max-height", `${output.panel.maxHeightPercent}%`);
    vars.setProperty("--sm-output-image-max-height", `${imageMaxHeight}vh`);
    vars.setProperty("--sm-output-image-padding", `${imagePadding}px`);
    vars.setProperty("--sm-output-meta-display", output.content.showMeta ? "block" : "none");
    vars.setProperty("--sm-output-footer-display", output.content.showFooter ? "block" : "none");
    vars.setProperty(
      "--sm-output-chord-display",
      output.content.showChords ? "inline-block" : "none",
    );
    vars.setProperty(
      "--sm-output-section-display",
      output.content.showSectionLabels ? "block" : "none",
    );
    vars.setProperty(
      "--sm-output-split-display",
      output.content.showSplitWords ? "inline" : "none",
    );
    vars.setProperty("--sm-output-fade-ms", `${output.fadeDurationMs}ms`);
    let mode = output.fade;
    if (target === "full") {
      // The Live transport controls the fullscreen page transition.
      mode = state.transition === "scroll" ? "scroll" : "template";
    }
    if (
      mode === "scroll" &&
      (output.content.pages === "upcoming" ||
        target === "stage" ||
        target === "chords")
    ) {
      mode = target === "main" ? "text" : "template";
    }
    fadeMode = mode;
    fadeMs = Math.max(0, output.fadeDurationMs);
  }

  function clockMarkup(mode) {
    if (mode === "analog") {
      return '<div class="sm-clock sm-clock-analog" aria-label="Clock"><div class="sm-clock-face"><span class="sm-clock-hand sm-clock-hour"></span><span class="sm-clock-hand sm-clock-minute"></span><span class="sm-clock-hand sm-clock-second"></span><span class="sm-clock-center"></span></div></div>';
    }
    return '<div class="sm-clock sm-clock-digital"></div>';
  }

  function renderClock() {
    if (!clockSettings?.enabled) return;
    const now = new Date();
    if (clockSettings.mode === "analog") {
      const seconds = now.getSeconds() + now.getMilliseconds() / 1000;
      const minutes = now.getMinutes() + seconds / 60;
      const hours = (now.getHours() % 12) + minutes / 60;
      const setHand = (selector, degrees) => {
        const hand = clockLayer.querySelector(selector);
        if (hand) hand.style.transform = `rotate(${degrees}deg)`;
      };
      setHand(".sm-clock-hour", hours * 30);
      setHand(".sm-clock-minute", minutes * 6);
      setHand(".sm-clock-second", seconds * 6);
      return;
    }
    const clock = clockLayer.querySelector(".sm-clock-digital");
    if (!clock) return;
    clock.textContent = now.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: Boolean(clockSettings.hour12),
      ...(clockSettings.seconds ? { second: "2-digit" } : {}),
    });
  }

  function applyClock(state) {
    const output = state.outputs && state.outputs[outputId];
    const clock = output?.clock ?? null;
    clockSettings = clock;
    if (!clock?.enabled) {
      document.body.classList.remove("sm-clock-visible");
      clockLayer.classList.remove("visible", "with-seconds");
      clockLayer.innerHTML = "";
      clockLayer.removeAttribute("data-position");
      clockMode = "";
      if (clockTimer) {
        clearInterval(clockTimer);
        clockTimer = null;
      }
      return;
    }
    const config = state.displayConfig || {};
    document.body.classList.add("sm-clock-visible");
    clockLayer.classList.add("visible");
    clockLayer.classList.toggle("with-seconds", clock.seconds);
    clockLayer.dataset.position = clock.position;
    clockLayer.style.setProperty("--sm-clock-size", `${clock.size}vw`);
    clockLayer.style.setProperty("--sm-clock-color", clock.color);
    clockLayer.style.setProperty(
      "--sm-clock-font",
      clock.fontFamily ||
        config.fontFamily ||
        '"Clear Sans", "Segoe UI", system-ui, -apple-system, sans-serif',
    );
    clockLayer.style.setProperty(
      "--sm-clock-shadow",
      clock.shadow
        ? "0 0.06em 0.18em rgba(0, 0, 0, 0.8), 0 0 0.03em rgba(0, 0, 0, 0.9)"
        : "none",
    );
    clockLayer.style.setProperty(
      "--sm-clock-filter",
      clock.shadow ? "drop-shadow(0 0.04em 0.08em rgba(0, 0, 0, 0.8))" : "none",
    );
    if (clockMode !== clock.mode) {
      clockMode = clock.mode;
      clockLayer.innerHTML = clockMarkup(clock.mode);
    }
    renderClock();
    if (!clockTimer) clockTimer = setInterval(renderClock, 500);
  }

  const VIDEO_STOP_FADE_MS = 500;
  const videoFadeStates = new Map();

  function playingVideos() {
    return Array.from(document.querySelectorAll(".slide-video video")).filter(
      (video) => !video.paused && !video.ended,
    );
  }

  function clearVideoFadeBodyClass() {
    if (!videoFadeStates.size) {
      document.body.classList.remove("sm-video-fading");
    }
  }

  function cancelVideoFade(video) {
    const state = videoFadeStates.get(video);
    if (!state) return;
    state.cancelled = true;
    if (state.raf) cancelAnimationFrame(state.raf);
    if (state.timer) clearTimeout(state.timer);
    video.volume = state.startVolume;
    state.wrapper?.classList.remove("sm-video-stopping");
    videoFadeStates.delete(video);
    clearVideoFadeBodyClass();
  }

  function finishVideoFade(video) {
    const state = videoFadeStates.get(video);
    if (!state || state.cancelled) return;
    if (state.raf) cancelAnimationFrame(state.raf);
    if (state.timer) clearTimeout(state.timer);
    video.pause();
    video.muted = true;
    video.volume = state.startVolume;
    state.wrapper?.classList.remove("sm-video-stopping");
    videoFadeStates.delete(video);
    clearVideoFadeBodyClass();
  }

  function fadeOutVideo(video) {
    if (videoFadeStates.has(video)) return;
    if (video.paused || video.ended) {
      video.muted = true;
      return;
    }
    const wrapper = video.closest(".slide-video");
    const startVolume = Number.isFinite(video.volume) ? video.volume : 1;
    const state = { startVolume, wrapper, cancelled: false, raf: 0, timer: 0 };
    videoFadeStates.set(video, state);
    document.body.classList.add("sm-video-fading");
    wrapper?.classList.add("sm-video-stopping");
    const started = performance.now();
    const step = (now) => {
      if (state.cancelled) return;
      const progress = Math.min(1, (now - started) / VIDEO_STOP_FADE_MS);
      video.volume = Math.max(0, startVolume * (1 - progress));
      if (progress < 1) {
        state.raf = requestAnimationFrame(step);
      } else {
        finishVideoFade(video);
      }
    };
    state.raf = requestAnimationFrame(step);
    // rAF is throttled in some kiosk/background cases; do not leave audio on.
    state.timer = setTimeout(() => finishVideoFade(video), VIDEO_STOP_FADE_MS + 120);
  }

  function fadeOutVideos() {
    playingVideos().forEach((video) => fadeOutVideo(video));
  }

  function cancelAllVideoFades() {
    for (const video of [...videoFadeStates.keys()]) cancelVideoFade(video);
    document.body.classList.remove("sm-video-fading");
  }

  function finishAllVideoFades() {
    for (const video of [...videoFadeStates.keys()]) finishVideoFade(video);
    document.body.classList.remove("sm-video-fading");
  }

  function applyVideoPlayback(state, blank, pageChangeFade = false) {
    const output = state.outputs && state.outputs[outputId];
    const show = output?.video?.show !== false;
    const audio = output?.video?.audio === true && !previewMuted;
    document.querySelectorAll(".slide-video video").forEach((video) => {
      if (blank || !show) {
        fadeOutVideo(video);
        return;
      }
      if (pageChangeFade && videoFadeStates.has(video)) return;
      cancelVideoFade(video);
      video.muted = !audio;
      const playing = video.play();
      if (playing && typeof playing.catch === "function") {
        playing.catch(() => {
          // Browsers can block unmuted autoplay until the display is
          // interacted with. Fall back to muted playback rather than
          // leaving a frozen frame.
          video.muted = true;
          video.play().catch(() => {});
        });
      }
    });
  }

  let backingMedia = null;
  let backingMediaKey = "";
  let backingWasPlaying = false;
  let backingPath = "";
  let backingClipStart = 0;
  let backingClipEnd = null;
  let backingCuePending = false;
  let backingStoppedAtEnd = false;
  let backingEndedReported = false;
  let backingClipRaf = 0;
  let backingResumeTime = null;
  let backingLastSavedAt = 0;
  let backingReportable = false;
  let backingPlayBlocked = false;
  let backingAudioEnabled = false;
  let backingShouldPlay = false;
  let backingIsVideo = false;

  function reportBackingStatus() {
    if (!backingMedia || !backingReportable || !backingPath) {
      if (lastReportedBackingPath) {
        lastReportedBackingPath = "";
        socket.emit("backing:status", null);
      }
      return;
    }
    try {
      lastReportedBackingPath = backingPath;
      socket.emit("backing:status", {
        outputId,
        path: backingPath,
        currentTime: Number.isFinite(backingMedia.currentTime)
          ? backingMedia.currentTime
          : 0,
        duration: Number.isFinite(backingMedia.duration) ? backingMedia.duration : 0,
        playing: !backingMedia.paused && !backingMedia.ended,
        blocked: backingPlayBlocked,
      });
    } catch {
      // Ignore reporting failures while media is detaching.
    }
  }

  function startBackingPlayback(media, isVideo) {
    if (!media) return;
    const attempt = media.play();
    if (!attempt || typeof attempt.then !== "function") return;
    attempt
      .then(() => {
        if (backingMedia !== media) return;
        backingPlayBlocked = false;
        reportBackingStatus();
      })
      .catch((error) => {
        if (backingMedia !== media) return;
        // Only mute as a fallback for a genuine autoplay-policy rejection.
        // Other errors (for example an interrupted play request) should not
        // leave a video playing silently until the next snapshot.
        if (!error || error.name !== "NotAllowedError") return;
        if (isVideo && !media.muted) {
          backingPlayBlocked = backingAudioEnabled;
          media.muted = true;
          const retry = media.play();
          if (retry && typeof retry.catch === "function") retry.catch(() => {});
          return;
        }
        backingPlayBlocked = true;
        reportBackingStatus();
      });
  }

  function unlockBackingPlayback() {
    const media = backingMedia;
    if (!media || !backingShouldPlay) return;
    media.muted = !backingAudioEnabled;
    if (media.paused || backingPlayBlocked) {
      startBackingPlayback(media, backingIsVideo);
    }
  }

  window.addEventListener("pointerdown", unlockBackingPlayback, true);
  window.addEventListener("keydown", unlockBackingPlayback, true);
  window.addEventListener("touchstart", unlockBackingPlayback, {
    capture: true,
    passive: true,
  });

  function backingStorageKey() {
    return `sm-backing:${outputId}:${previewMuted ? "preview" : "live"}`;
  }

  function readSavedBackingTime(path) {
    try {
      const raw = window.sessionStorage.getItem(backingStorageKey());
      if (!raw) return null;
      const saved = JSON.parse(raw);
      if (!saved || saved.path !== path) return null;
      const currentTime = Number(saved.currentTime);
      const savedAt = Number(saved.savedAt);
      if (!Number.isFinite(currentTime) || !Number.isFinite(savedAt)) return null;
      if (Date.now() - savedAt > 5 * 60_000) return null;
      return Math.max(0, currentTime);
    } catch {
      return null;
    }
  }

  function saveBackingTime(force = false) {
    if (!backingMedia || !backingPath) return;
    const nowMs = Date.now();
    if (!force && nowMs - backingLastSavedAt < 1000) return;
    backingLastSavedAt = nowMs;
    try {
      window.sessionStorage.setItem(
        backingStorageKey(),
        JSON.stringify({
          path: backingPath,
          currentTime: Number.isFinite(backingMedia.currentTime)
            ? Math.max(0, backingMedia.currentTime)
            : 0,
          savedAt: nowMs,
        }),
      );
    } catch {
      // Session storage can be unavailable in locked-down kiosks.
    }
  }

  function clearSavedBackingTime() {
    backingLastSavedAt = 0;
    try {
      window.sessionStorage.removeItem(backingStorageKey());
    } catch {
      // Ignore storage failures.
    }
  }

  function stopBackingClipLoop() {
    if (backingClipRaf) {
      cancelAnimationFrame(backingClipRaf);
      backingClipRaf = 0;
    }
  }

  function setBackingTime(media, seconds) {
    const target = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    try {
      const maximum =
        Number.isFinite(media.duration) && media.duration > 0
          ? Math.max(0, media.duration - 0.05)
          : target;
      media.currentTime = Math.min(target, maximum);
    } catch {
      // Ignore seek errors while metadata is not loaded.
    }
  }

  function reportBackingEnded() {
    if (backingEndedReported) return;
    backingEndedReported = true;
    if (backingPath) {
      socket.emit("backing:ended", { outputId, path: backingPath });
    }
  }

  function finishBackingAtEnd(media) {
    if (backingStoppedAtEnd) return;
    backingStoppedAtEnd = true;
    stopBackingClipLoop();
    clearSavedBackingTime();
    try {
      media.pause();
    } catch {
      // Ignore pause failures on detached media.
    }
    reportBackingEnded();
  }

  function checkBackingClipEnd() {
    backingClipRaf = 0;
    const media = backingMedia;
    if (!media) return;
    if (
      backingClipEnd != null &&
      !media.paused &&
      !media.ended &&
      Number.isFinite(media.currentTime) &&
      media.currentTime >= backingClipEnd - 0.02
    ) {
      finishBackingAtEnd(media);
      return;
    }
    if (!media.paused && !media.ended) {
      backingClipRaf = requestAnimationFrame(checkBackingClipEnd);
    }
  }

  function watchBackingClipEnd() {
    if (!backingClipRaf && backingClipEnd != null && backingMedia && !backingMedia.paused) {
      backingClipRaf = requestAnimationFrame(checkBackingClipEnd);
    }
  }

  function clearBackingMedia() {
    stopBackingClipLoop();
    if (backingMedia) {
      backingMedia.pause();
      backingMedia.removeAttribute("src");
      backingMedia.load();
      backingMedia = null;
    }
    backingLayer.replaceChildren();
    backingMediaKey = "";
    backingPath = "";
    backingClipStart = 0;
    backingClipEnd = null;
    backingCuePending = false;
    backingResumeTime = null;
    backingStoppedAtEnd = false;
    backingEndedReported = false;
    backingReportable = false;
    backingPlayBlocked = false;
    backingAudioEnabled = false;
    backingShouldPlay = false;
    backingIsVideo = false;
    clearSavedBackingTime();
    backingLayer.style.display = "none";
    document.body.classList.remove(
      "sm-backing-video-fullscreen",
      "sm-backing-video-boxed",
    );
  }

  function applyBackingTrack(state, output, blank, previewing) {
    const track = state.backingTrack && !previewing ? state.backingTrack : null;
    if (!track || !track.path) {
      if (backingMedia) clearBackingMedia();
      backingWasPlaying = false;
      backingPath = "";
      backingClipStart = 0;
      backingClipEnd = null;
      backingCuePending = false;
      backingResumeTime = null;
      backingStoppedAtEnd = false;
      backingEndedReported = false;
      backingReportable = false;
      backingPlayBlocked = false;
      backingAudioEnabled = false;
      backingShouldPlay = false;
      backingIsVideo = false;
      clearSavedBackingTime();
      stopBackingClipLoop();
      document.body.classList.remove(
        "sm-backing-video-fullscreen",
        "sm-backing-video-boxed",
      );
      return;
    }
    const startRaw = Number(track.startSeconds);
    const clipStart = Number.isFinite(startRaw) && startRaw > 0 ? startRaw : 0;
    const endRaw = Number(track.endSeconds);
    const clipEnd =
      Number.isFinite(endRaw) && endRaw > clipStart ? endRaw : null;
    backingClipStart = clipStart;
    backingClipEnd = clipEnd;
    backingPath = track.path;
    const isVideo = track.mediaType === "video";
    const showVideo = isVideo && output?.video?.show !== false;
    const audio = output?.video?.backingTrackAudio === true && !previewMuted;
    backingIsVideo = isVideo;
    backingAudioEnabled = audio;
    if (!showVideo && !audio) {
      backingReportable = false;
      backingPlayBlocked = false;
      backingShouldPlay = false;
      stopBackingClipLoop();
      if (backingMedia) backingMedia.pause();
      backingLayer.style.display = "none";
      document.body.classList.remove(
        "sm-backing-video-fullscreen",
        "sm-backing-video-boxed",
      );
      if (!track.playing) {
        if (backingWasPlaying && backingMedia) setBackingTime(backingMedia, clipStart);
        backingCuePending = true;
        backingResumeTime = null;
        backingStoppedAtEnd = false;
        backingEndedReported = false;
        clearSavedBackingTime();
      }
      backingWasPlaying = track.playing;
      return;
    }
    const mediaKey = `${track.path}:${track.mediaType}`;
    if (backingMediaKey !== mediaKey) {
      const resumeTime = readSavedBackingTime(track.path);
      clearBackingMedia();
      backingPath = track.path;
      backingClipStart = clipStart;
      backingClipEnd = clipEnd;
      const media = document.createElement(isVideo ? "video" : "audio");
      media.className = "sm-backing-media";
      media.preload = "auto";
      if (isVideo) media.playsInline = true;
      media.src = `/display/videos/file?path=${encodeURIComponent(
        track.path,
      )}&token=${encodeURIComponent(token)}`;
      media.addEventListener("timeupdate", () => {
        if (backingMedia !== media) return;
        if (
          backingClipEnd != null &&
          !media.paused &&
          !media.ended &&
          Number.isFinite(media.currentTime) &&
          media.currentTime >= backingClipEnd - 0.02
        ) {
          finishBackingAtEnd(media);
          return;
        }
        saveBackingTime();
      });
      media.addEventListener("ended", () => {
        if (backingMedia !== media) return;
        backingStoppedAtEnd = true;
        stopBackingClipLoop();
        clearSavedBackingTime();
        reportBackingEnded();
      });
      media.addEventListener("canplay", () => {
        if (backingMedia !== media) return;
        if (backingShouldPlay && media.paused && !backingPlayBlocked) {
          startBackingPlayback(media, isVideo);
        }
      });
      media.addEventListener("play", () => {
        if (backingMedia !== media) return;
        watchBackingClipEnd();
      });
      media.addEventListener("pause", () => {
        if (backingMedia !== media) return;
        stopBackingClipLoop();
      });
      backingLayer.appendChild(media);
      backingMedia = media;
      backingMediaKey = mediaKey;
      backingCuePending = true;
      backingResumeTime = resumeTime;
      backingStoppedAtEnd = false;
      backingEndedReported = false;
    }
    const media = backingMedia;
    if (!media) return;
    backingReportable = true;
    document.body.classList.toggle(
      "sm-backing-video-fullscreen",
      isVideo && showVideo && track.videoMode === "fullscreen",
    );
    document.body.classList.toggle(
      "sm-backing-video-boxed",
      isVideo && showVideo && track.videoMode !== "fullscreen",
    );
    backingLayer.style.display = isVideo && showVideo ? "block" : "none";
    if (!(backingPlayBlocked && audio)) {
      media.muted = !audio;
    }
    const shouldPlay = track.playing && !blank;
    backingShouldPlay = shouldPlay;
    if (shouldPlay) {
      if (!backingStoppedAtEnd) {
        if (backingCuePending) {
          const resume = backingResumeTime;
          backingResumeTime = null;
          const target =
            resume != null &&
            resume > clipStart &&
            (clipEnd == null || resume < clipEnd - 0.05)
              ? resume
              : clipStart;
          setBackingTime(media, target);
          backingCuePending = false;
        }
        if (media.paused) startBackingPlayback(media, isVideo);
        watchBackingClipEnd();
      }
    } else {
      if (!media.paused) media.pause();
      stopBackingClipLoop();
      if (!track.playing) {
        if (backingWasPlaying) setBackingTime(media, clipStart);
        backingCuePending = true;
        backingResumeTime = null;
        backingStoppedAtEnd = false;
        backingEndedReported = false;
        backingPlayBlocked = false;
        clearSavedBackingTime();
      }
    }
    backingWasPlaying = track.playing;
  }

  function applyRotations() {
    document.querySelectorAll("[data-rotation]").forEach((element) => {
      const angle = Number(element.dataset.rotation) || 0;
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (!angle) {
        element.style.transform = "";
        return;
      }
      if (!width || !height) {
        element.style.transform = `rotate(${angle}deg)`;
        return;
      }
      const radians = Math.abs((angle * Math.PI) / 180);
      const cos = Math.abs(Math.cos(radians));
      const sin = Math.abs(Math.sin(radians));
      const scale = Math.min(
        width / (width * cos + height * sin),
        height / (width * sin + height * cos),
      );
      element.style.transform = `rotate(${angle}deg) scale(${scale})`;
    });
  }

  function applyVideoSeek(state) {
    const seek = state.videoSeek;
    if (!seek) return;
    const videos = document.querySelectorAll(".slide-video video");
    if (!videos.length) return;
    if (seek.token === lastVideoSeekToken) return;
    lastVideoSeekToken = seek.token;
    videos.forEach((video) => {
      const seekNow = () => {
        const maximum = Number.isFinite(video.duration)
          ? Math.max(0, video.duration - 0.05)
          : seek.seconds;
        video.currentTime = Math.max(0, Math.min(seek.seconds, maximum));
      };
      if (video.readyState >= 1) {
        seekNow();
      } else {
        video.addEventListener("loadedmetadata", seekNow, { once: true });
      }
    });
  }

  function applyWatermark(state) {
    const output = state.outputs && state.outputs[outputId];
    const watermark = output?.watermark ?? null;
    if (!watermark?.enabled) {
      watermarkLayer.classList.remove("visible");
      if (watermarkKey) {
        watermarkLayer.replaceChildren();
        watermarkKey = "";
      }
      return;
    }
    const key = JSON.stringify([
      watermark.imagePath,
      watermark.position,
      watermark.size,
      watermark.opacity,
      watermark.halo,
    ]);
    if (key !== watermarkKey) {
      watermarkKey = key;
      watermarkLayer.dataset.position = watermark.position;
      watermarkLayer.style.setProperty("--sm-watermark-size", `${watermark.size}vw`);
      watermarkLayer.style.setProperty("--sm-watermark-opacity", String(watermark.opacity));
      watermarkLayer.style.setProperty(
        "--sm-watermark-halo",
        watermark.halo
          ? "drop-shadow(0 0 0.25vw rgba(0, 0, 0, 0.9)) drop-shadow(0 0 0.65vw rgba(0, 0, 0, 0.55))"
          : "none",
      );
      const wrap = document.createElement("div");
      wrap.className = watermark.halo ? "sm-watermark halo" : "sm-watermark";
      const image = document.createElement("img");
      image.alt = "";
      image.addEventListener("error", () => wrap.remove());
      image.src = watermark.imagePath
        ? `/display/images/file?path=${encodeURIComponent(watermark.imagePath)}&token=${encodeURIComponent(token)}`
        : `/display/branding/logo?token=${encodeURIComponent(token)}`;
      wrap.appendChild(image);
      watermarkLayer.replaceChildren(wrap);
    }
    watermarkLayer.classList.add("visible");
  }

  let stingerCommitTimer = null;
  let stingerEndTimer = null;
  let pendingStingerPage = "";
  let displayedPageKey = "";
  let displayedHalfIndex = null;
  let displayedScrollPageIndex = null;
  let scrollContextKey = "";
  let pageScrollActive = false;
  let pageScrollShowing = false;

  function checkHeartbeat() {
    if (document.visibilityState === "hidden") return;
    if (Date.now() - lastHeartbeat <= HEARTBEAT_TIMEOUT_MS) {
      return;
    }
    if (!heartbeatReconnectAttempted) {
      // Try a fresh socket connection first. Reloading the page resets media
      // elements, so keep it as a last resort for genuinely stale displays.
      heartbeatReconnectAttempted = true;
      lastHeartbeat = Date.now();
      try {
        socket.disconnect();
        socket.connect();
      } catch {
        // The reload watchdog below will still run if reconnecting fails.
      }
      return;
    }
    window.location.reload();
  }

  setInterval(checkHeartbeat, HEARTBEAT_CHECK_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      saveBackingTime(true);
      return;
    }
    lastHeartbeat = Date.now();
    heartbeatReconnectAttempted = false;
  });
  window.addEventListener("pagehide", () => saveBackingTime(true));

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function templateFor(state) {
    const templates = state.templates || {};
    return (
      templates[target] ||
      templates.main || {
        html: '<div class="sm-template"><div class="sm-content">{{content}}</div><div class="sm-footer">{{footer}}</div></div>',
        css: "",
      }
    );
  }

  function splitPageHtml(pageHtml, maxLines) {
    const wrapper = document.createElement("div");
    wrapper.innerHTML = pageHtml;
    const root = wrapper.firstElementChild;
    if (!root || !root.classList.contains("slide-inner")) return null;
    const children = Array.from(root.children);
    const lineCount = children.filter((child) => child.classList.contains("line")).length;
    if (lineCount < 1) return null;
    const make = (nodes) => {
      const clone = root.cloneNode(false);
      for (const node of nodes) clone.appendChild(node.cloneNode(true));
      return clone.outerHTML;
    };
    if (lineCount <= Math.max(1, Math.ceil((maxLines || 4) / 2))) {
      return { top: make(children), bottom: make([]) };
    }
    const target = Math.ceil(lineCount / 2);
    let seen = 0;
    let split = children.length;
    for (let index = 0; index < children.length; index += 1) {
      if (children[index].classList.contains("line")) {
        seen += 1;
        if (seen >= target) {
          split = index + 1;
          break;
        }
      }
    }
    while (split > 0 && children[split - 1]?.classList.contains("section-label")) {
      split -= 1;
    }
    if (split <= 0 || split >= children.length) return null;
    return { top: make(children.slice(0, split)), bottom: make(children.slice(split)) };
  }

  function halfTrackHtml(pages, maxLines) {
    const splits = pages.map((page) => splitPageHtml(page.html, maxLines));
    if (splits.every(Boolean)) {
      return {
        natural: true,
        html: splits
          .flatMap((split) => [split.top, split.bottom])
          .map((html) => `<div class="sm-half-segment">${html}</div>`)
          .join(""),
      };
    }
    return {
      natural: false,
      html: pages
        .map(
          (item, index) =>
            `<div class="sm-half-page" style="top:${index * 100}%">${item.html}</div>`,
        )
        .join(""),
    };
  }

  function halfWindowHtml(state, halfFrom, halfTo, halfHeight, halfMax) {
    const track = halfTrackHtml(state.pages || [], state.maxLines);
    const heightStyle = track.natural
      ? ""
      : ` style="height:${Math.max(120, Math.round(halfHeight || 0))}px"`;
    const transformStyle = track.natural
      ? ""
      : ` style="transform:translateY(-${halfFrom * 50}%)"`;
    return `<div class="sm-half-window${
      track.natural ? " sm-half-natural" : ""
    }" data-half-from="${halfFrom}" data-half-to="${halfTo}" data-half-max="${Math.max(
      120,
      Math.round(halfMax || 0),
    )}"${heightStyle}><div class="sm-half-track"${transformStyle}>${
      track.html
    }</div><div class="sm-half-fade"></div></div>`;
  }

  function scrollTrackHtml(pages) {
    return pages
      .map(
        (item, index) =>
          `<div class="sm-scroll-page" style="top:${index * 100}%">${item.html}</div>`,
      )
      .join("");
  }

  function stageHalfPreviewHtml(state) {
    const pages = state.pages || [];
    const page = pages[state.pageIndex];
    if (!page) return null;
    const offset = state.halfPageOffset ? 1 : 0;
    let first;
    let second;
    let remainingStart;
    if (offset === 1) {
      const current = splitPageHtml(page.html, state.maxLines);
      const next = pages[state.pageIndex + 1];
      const nextSplit = next ? splitPageHtml(next.html, state.maxLines) : null;
      if (!current || !nextSplit) return null;
      first = current.bottom;
      second = nextSplit.top;
      remainingStart = state.pageIndex + 2;
    } else {
      const current = splitPageHtml(page.html, state.maxLines);
      if (!current) return null;
      first = current.top;
      second = current.bottom;
      remainingStart = state.pageIndex + 1;
    }
    const remaining = pages
      .slice(remainingStart)
      .map(
        (item) =>
          `<div class="sm-page sm-page-upcoming"><div class="sm-page-label">Page ${item.index + 1}</div>${item.html}</div>`,
      )
      .join("");
    return `<div class="sm-half-preview"><div class="sm-half-preview-part">${first}</div><div class="sm-half-preview-part">${second}</div></div>${remaining}`;
  }

  function compose(state, template, halfHeight = 0, scrollHeight = 0, availableHeight = 0) {
    const page = state.pages && state.pages[state.pageIndex];
    const pageNumber = page ? state.pageIndex + 1 : 0;
    const halfMode =
      Boolean(state.halfPageMode) &&
      Boolean(state.pages?.length) &&
      target !== "stage" &&
      target !== "chords";
    const halfTo = state.pageIndex * 2 + (state.halfPageOffset ? 1 : 0);
    const halfFrom = displayedHalfIndex ?? state.pageIndex * 2;
    const output = state.outputs && state.outputs[outputId];
    const showUpcoming = output
      ? output.content.pages === "upcoming"
      : target === "stage" || target === "chords";
    const stageHalfHtml =
      showUpcoming && state.halfPageMode && (target === "stage" || target === "chords")
        ? stageHalfPreviewHtml(state)
        : null;
    const contextKey = `${state.setlistId || ""}:${state.itemIndex}:${state.title || ""}`;
    const canPageScroll =
      fadeMode === "scroll" &&
      !halfMode &&
      !showUpcoming &&
      Boolean(state.pages?.length) &&
      contextKey === scrollContextKey;
    const scrollTo = state.pageIndex;
    const scrollFrom =
      canPageScroll && displayedScrollPageIndex != null
        ? displayedScrollPageIndex
        : scrollTo;
    const scrollDistance =
      displayedScrollPageIndex == null ? null : Math.abs(scrollTo - displayedScrollPageIndex);
    const scrollView =
      canPageScroll &&
      (scrollDistance === 1 || (scrollDistance === 0 && pageScrollShowing));
    pageScrollActive = scrollView;
    const livePages =
      halfMode
        ? halfWindowHtml(
            state,
            halfFrom,
            halfTo,
            halfHeight,
            availableHeight > 0 ? availableHeight : halfHeight,
          )
        : stageHalfHtml
          ? stageHalfHtml
        : scrollView
          ? `<div class="sm-scroll-window" data-scroll-from="${scrollFrom}" data-scroll-to="${scrollTo}" data-scroll-max="${Math.max(
              120,
              Math.round(availableHeight > 0 ? availableHeight : scrollHeight || 0),
            )}" style="height:${Math.max(
              120,
              Math.round(scrollHeight || 0),
            )}px"><div class="sm-scroll-track" style="transform:translateY(-${scrollFrom * 100}%)">${scrollTrackHtml(
              state.pages || [],
            )}</div><div class="sm-scroll-fade"></div></div>`
        : showUpcoming
        ? (state.pages || [])
            .slice(state.pageIndex)
            .map((item, offset) => {
              const isCurrent = offset === 0;
              const label = isCurrent
                ? ""
                : `<div class="sm-page-label">Page ${item.index + 1}</div>`;
              return `<div class="sm-page ${isCurrent ? "sm-page-current" : "sm-page-upcoming"}">${label}${item.html}</div>`;
            })
            .join("")
        : page
          ? page.html
          : "";
    displayedHalfIndex = halfMode ? halfTo : state.pages?.length ? state.pageIndex * 2 : null;
    if (!halfMode) {
      displayedScrollPageIndex = scrollTo;
      scrollContextKey = contextKey;
      pageScrollShowing = scrollView;
    } else {
      pageScrollShowing = false;
    }
    const isImage = state.mode === "image" || state.mode === "image_list";
    const replacements = {
      content: livePages,
      footer: escapeHtml(state.footer || ""),
      title: isImage ? "" : escapeHtml(state.title || ""),
      section: isImage ? "" : escapeHtml(page?.section || ""),
      page: String(pageNumber),
      pageCount: String(state.pageCount || 0),
      role: target,
      meta: page && !isImage ? ` · ${pageNumber} / ${state.pageCount}` : "",
    };
    return template.html.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) =>
      Object.prototype.hasOwnProperty.call(replacements, key) ? replacements[key] : "",
    );
  }

  function currentPageKey(state) {
    const page = state.pages && state.pages[state.pageIndex];
    if (!page || state.mode === "idle") return "";
    return `${state.setlistId || ""}:${state.itemIndex}:${state.pageIndex}`;
  }

  function cancelFade() {
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = null;
    document.body.classList.remove("sm-fading", "sm-text-fading");
  }

  function cancelStinger() {
    if (stingerCommitTimer) clearTimeout(stingerCommitTimer);
    if (stingerEndTimer) clearTimeout(stingerEndTimer);
    stingerCommitTimer = null;
    stingerEndTimer = null;
    stingerLayer.classList.remove("playing");
    stingerLayer.innerHTML = "";
    pendingStingerPage = "";
  }

  function playStinger(stinger, pageKey, commit) {
    cancelFade();
    cancelStinger();
    const duration = Math.max(200, Number(stinger.durationMs) || 1000);
    const coverAt = Math.max(120, Math.round(duration * 0.45));
    pendingStingerPage = pageKey;
    // Restart the inline SVG animation from the beginning.
    stingerLayer.innerHTML = "";
    void stingerLayer.offsetWidth;
    stingerLayer.innerHTML = stinger.render;
    stingerLayer.classList.add("playing");
    stingerCommitTimer = setTimeout(() => {
      stingerCommitTimer = null;
      commit();
    }, coverAt);
    stingerEndTimer = setTimeout(() => {
      stingerEndTimer = null;
      stingerLayer.classList.remove("playing");
      stingerLayer.innerHTML = "";
      pendingStingerPage = "";
    }, duration);
  }

  function tarpLayerSelector() {
    return target === "main" ? ".tarp-lowerthird-layer" : ".tarp-normal-layer";
  }

  function tarpTransform(base, value) {
    return base && base !== "none" ? `${value} ${base}` : value;
  }

  function applyTarpAnimations(element) {
    let animations = [];
    try {
      animations = JSON.parse(element.dataset.tarpAnimations || "[]");
    } catch {
      animations = [];
    }
    if (!Array.isArray(animations)) return;
    const naturalOpacity = getComputedStyle(element).opacity;
    const baseTransform = element.style.transform || "none";
    for (const animation of animations) {
      const duration = Math.max(0, Number(animation?.durationMs) || 0);
      if (!duration) continue;
      const options = {
        delay: Math.max(0, Number(animation?.delayMs) || 0),
        duration,
        easing: animation?.easing || "ease",
        fill: "both",
      };
      if (animation.type === "fade-in") {
        element.animate([{ opacity: 0 }, { opacity: naturalOpacity }], options);
      } else if (animation.type === "fade-out") {
        element.animate([{ opacity: naturalOpacity }, { opacity: 0 }], options);
      } else if (animation.type === "slide-in") {
        element.animate(
          [
            { transform: tarpTransform(baseTransform, "translateY(8%)") },
            { transform: baseTransform },
          ],
          options,
        );
      } else if (animation.type === "move") {
        element.animate(
          [
            { transform: tarpTransform(baseTransform, "translateX(-6%)") },
            { transform: baseTransform },
          ],
          options,
        );
      } else if (animation.type === "scale") {
        element.animate(
          [
            { transform: tarpTransform(baseTransform, "scale(0.82)") },
            { transform: baseTransform },
          ],
          options,
        );
      } else if (animation.type === "rotate") {
        element.animate(
          [
            { transform: tarpTransform(baseTransform, "rotate(-10deg)") },
            { transform: baseTransform },
          ],
          options,
        );
      }
    }
  }

  function swapTarpRoot(nextTemplate, animate) {
    const oldTarp = root.querySelector(".tarp-page-root");
    const newTarp = nextTemplate.querySelector(".tarp-page-root");
    if (!oldTarp || !newTarp) return false;
    const selector = tarpLayerSelector();
    const oldCanvas = oldTarp.querySelector(`${selector} .tarp-canvas`);
    const newCanvas = newTarp.querySelector(`${selector} .tarp-canvas`);
    if (!oldCanvas || !newCanvas) return false;

    const oldObjects = new Map();
    if (animate) {
      const canvasRect = oldCanvas.getBoundingClientRect();
      oldCanvas.querySelectorAll("[data-tarp-object-id]").forEach((element) => {
        const rect = element.getBoundingClientRect();
        oldObjects.set(element.dataset.tarpObjectId, {
          x: rect.left - canvasRect.left,
          y: rect.top - canvasRect.top,
          width: rect.width,
          height: rect.height,
          opacity: Number(getComputedStyle(element).opacity),
        });
      });
    }

    // Keep an unchanged Tarp background node alive across the swap so CSS/SVG
    // animations do not restart and the background never fades.
    const oldBackground = oldCanvas.querySelector(":scope > .tarp-background");
    const newBackground = newCanvas.querySelector(":scope > .tarp-background");
    if (
      oldBackground &&
      newBackground &&
      oldCanvas.dataset.tarpBg === newCanvas.dataset.tarpBg
    ) {
      newBackground.replaceWith(oldBackground);
    }

    const newObjects = Array.from(newCanvas.querySelectorAll("[data-tarp-object-id]"));
    for (const element of newObjects) element.style.visibility = "hidden";
    root.replaceChildren(nextTemplate);
    if (!animate) {
      for (const element of newObjects) element.style.visibility = "";
      return true;
    }

    const mode = newTarp.dataset.tarpObjectMode || "animate";
    const duration = Math.max(1, Number(newTarp.dataset.tarpDuration) || 500);
    const easing = newTarp.dataset.tarpEasing || "ease";
    const newCanvasRect = newCanvas.getBoundingClientRect();

    for (const element of newObjects) {
      const naturalOpacity = element.style.opacity || "1";
      const baseTransform = element.style.transform || "none";
      const naturalTransformOrigin = element.style.transformOrigin;
      const old = oldObjects.get(element.dataset.tarpObjectId);
      element.style.visibility = "";
      if (mode === "migrate" && old) {
        const rect = element.getBoundingClientRect();
        const dx = old.x - (rect.left - newCanvasRect.left);
        const dy = old.y - (rect.top - newCanvasRect.top);
        const sx = rect.width > 0 ? old.width / rect.width : 1;
        const sy = rect.height > 0 ? old.height / rect.height : 1;
        const initial = tarpTransform(
          baseTransform,
          `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
        );
        element.style.transformOrigin = "top left";
        element.style.transform = initial;
        element.style.opacity = String(old.opacity);
        const animation = element.animate(
          [
            { transform: initial, opacity: old.opacity },
            { transform: baseTransform, opacity: Number(naturalOpacity) },
          ],
          { duration, easing, fill: "both" },
        );
        animation.onfinish = () => {
          animation.cancel();
          element.style.transform = baseTransform;
          element.style.transformOrigin = naturalTransformOrigin;
          element.style.opacity = naturalOpacity;
        };
      } else if (mode === "migrate") {
        const initial = tarpTransform(baseTransform, "scale(0.96)");
        element.style.transform = initial;
        element.style.opacity = "0";
        const animation = element.animate(
          [
            { transform: initial, opacity: 0 },
            { transform: baseTransform, opacity: Number(naturalOpacity) },
          ],
          { duration, easing, fill: "both" },
        );
        animation.onfinish = () => {
          animation.cancel();
          element.style.transform = baseTransform;
          element.style.opacity = naturalOpacity;
        };
      } else {
        applyTarpAnimations(element);
      }
    }
    return true;
  }

  function swapHtml(html, animateTarp = false) {
    const parsed = document.createElement("template");
    parsed.innerHTML = html;
    const nextTemplate = parsed.content.firstElementChild;
    if (
      nextTemplate?.classList.contains("sm-template") &&
      root.querySelector(".tarp-page-root") &&
      nextTemplate.querySelector(".tarp-page-root") &&
      swapTarpRoot(nextTemplate, animateTarp)
    ) {
      return;
    }
    if (target === "main" && root.firstElementChild?.classList.contains("sm-template")) {
      const currentTemplate = root.firstElementChild;
      const currentPanel = currentTemplate.querySelector(".sm-lowerthird-panel");
      const nextPanel = nextTemplate?.querySelector(".sm-lowerthird-panel");
      const currentContent = currentPanel?.querySelector(".sm-content");
      const nextContent = nextPanel?.querySelector(".sm-content");
      const currentFooter = currentPanel?.querySelector(".sm-footer");
      const nextFooter = nextPanel?.querySelector(".sm-footer");
      if (
        nextTemplate &&
        nextTemplate.classList.contains("sm-template") &&
        currentPanel &&
        nextPanel &&
        currentContent &&
        nextContent
      ) {
        currentTemplate.className = nextTemplate.className;
        currentPanel.className = nextPanel.className;
        currentContent.className = nextContent.className;
        currentContent.innerHTML = nextContent.innerHTML;
        if (currentFooter && nextFooter) {
          currentFooter.className = nextFooter.className;
          currentFooter.innerHTML = nextFooter.innerHTML;
        } else if (currentFooter && !nextFooter) {
          currentFooter.remove();
        } else if (!currentFooter && nextFooter) {
          currentPanel.appendChild(nextFooter);
        }
        return;
      }
    }
    root.innerHTML = html;
  }

  function startHalfScroll() {
    const halfWindow = root.querySelector(".sm-half-window");
    if (!halfWindow) return;
    const from = Number(halfWindow.dataset.halfFrom);
    const to = Number(halfWindow.dataset.halfTo);
    const track = halfWindow.querySelector(".sm-half-track");
    if (!track || !Number.isFinite(from) || !Number.isFinite(to)) return;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

    if (!halfWindow.classList.contains("sm-half-natural")) {
      track.style.transform = `translateY(-${from * 50}%)`;
      if (from === to || reducedMotion || typeof track.animate !== "function") {
        track.style.transform = `translateY(-${to * 50}%)`;
        return;
      }
      const duration = 900;
      const easing = "cubic-bezier(0.4, 0, 0.2, 1)";
      const animation = track.animate(
        [
          { transform: `translateY(-${from * 50}%)` },
          { transform: `translateY(-${to * 50}%)` },
        ],
        { duration, easing, fill: "forwards" },
      );
      animation.finished
        .then(() => {
          track.style.transform = `translateY(-${to * 50}%)`;
        })
        .catch(() => undefined);
      const fade = halfWindow.querySelector(".sm-half-fade");
      if (fade) {
        fade.animate([{ opacity: 0.8 }, { opacity: 0 }], {
          duration,
          easing: "ease-out",
          fill: "forwards",
        });
      }
      return;
    }

    const segments = Array.from(track.querySelectorAll(".sm-half-segment"));
    if (!segments.length) return;
    const offsets = [0];
    for (const segment of segments) {
      offsets.push(offsets[offsets.length - 1] + segment.getBoundingClientRect().height);
    }
    const fromIndex = Math.min(Math.max(0, Math.round(from)), segments.length - 1);
    const toIndex = Math.min(Math.max(0, Math.round(to)), segments.length - 1);
    const maxHeight = Number(halfWindow.dataset.halfMax) || window.innerHeight;
    const pairHeight = (index) =>
      Math.min(
        maxHeight,
        Math.max(1, offsets[Math.min(index + 2, offsets.length - 1)] - offsets[index]),
      );
    const fromOffset = offsets[fromIndex];
    const toOffset = offsets[toIndex];
    const startHeight = pairHeight(fromIndex);
    const endHeight = pairHeight(toIndex);
    halfWindow.style.height = `${startHeight}px`;
    track.style.transform = `translateY(-${fromOffset}px)`;
    if (fromOffset === toOffset && startHeight === endHeight) return;

    if (
      reducedMotion ||
      typeof track.animate !== "function" ||
      typeof halfWindow.animate !== "function"
    ) {
      halfWindow.style.height = `${endHeight}px`;
      track.style.transform = `translateY(-${toOffset}px)`;
      return;
    }

    const duration = 900;
    const easing = "cubic-bezier(0.4, 0, 0.2, 1)";
    const trackAnimation = track.animate(
      [
        { transform: `translateY(-${fromOffset}px)` },
        { transform: `translateY(-${toOffset}px)` },
      ],
      { duration, easing, fill: "forwards" },
    );
    const windowAnimation = halfWindow.animate(
      [{ height: `${startHeight}px` }, { height: `${endHeight}px` }],
      { duration, easing, fill: "forwards" },
    );
    Promise.allSettled([trackAnimation.finished, windowAnimation.finished]).then(() => {
      halfWindow.style.height = `${endHeight}px`;
      track.style.transform = `translateY(-${toOffset}px)`;
    });
    const fade = halfWindow.querySelector(".sm-half-fade");
    if (fade) {
      fade.animate([{ opacity: 0.8 }, { opacity: 0 }], {
        duration,
        easing: "ease-out",
        fill: "forwards",
      });
    }
  }

  function lineVisualRows(element) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const tops = new Set();
    let node = walker.nextNode();
    while (node) {
      const parent = node.parentElement;
      if (
        node.nodeValue?.trim() &&
        !parent?.closest(".chord, .section-label, sup")
      ) {
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (rect.width || rect.height) tops.add(Math.round(rect.top / 4));
        }
      }
      node = walker.nextNode();
    }
    return tops.size;
  }

  // A line-height below 1 makes the second visual row of a wrapped lyric
  // overlap the first. Mark those lines so the stylesheet can loosen them.
  function markWrappedLines(scope = root) {
    for (const line of scope.querySelectorAll(".line")) {
      line.classList.toggle("sm-line-wrapped", lineVisualRows(line) > 1);
    }
  }

  function fitPageScrollHeight(scrollWindow) {
    const pages = Array.from(scrollWindow.querySelectorAll(".sm-scroll-page"));
    if (!pages.length) return;
    // A wrapped line can make the incoming page taller than the outgoing one.
    // Size the window to the tallest page so the scroll never clips either end.
    const maxHeight = Number(scrollWindow.dataset.scrollMax) || window.innerHeight;
    let contentHeight = 0;
    for (const page of pages) {
      const content = page.firstElementChild;
      contentHeight = Math.max(
        contentHeight,
        content ? content.getBoundingClientRect().height : 0,
        content ? content.scrollHeight : 0,
      );
    }
    const height = Math.min(maxHeight, Math.max(120, contentHeight));
    scrollWindow.style.height = `${height}px`;
  }

  function startPageScroll() {
    const scrollWindow = root.querySelector(".sm-scroll-window");
    if (!scrollWindow) return;
    const from = Number(scrollWindow.dataset.scrollFrom);
    const to = Number(scrollWindow.dataset.scrollTo);
    const track = scrollWindow.querySelector(".sm-scroll-track");
    if (!track || !Number.isFinite(from) || !Number.isFinite(to)) return;
    fitPageScrollHeight(scrollWindow);
    track.style.transform = `translateY(-${from * 100}%)`;
    if (
      from === to ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ||
      typeof track.animate !== "function"
    ) {
      track.style.transform = `translateY(-${to * 100}%)`;
      return;
    }
    const duration = Math.max(400, fadeMs || 700);
    const easing = "cubic-bezier(0.4, 0, 0.2, 1)";
    const animation = track.animate(
      [
        { transform: `translateY(-${from * 100}%)` },
        { transform: `translateY(-${to * 100}%)` },
      ],
      { duration, easing, fill: "forwards" },
    );
    animation.finished
      .then(() => {
        track.style.transform = `translateY(-${to * 100}%)`;
      })
      .catch(() => undefined);
    const fade = scrollWindow.querySelector(".sm-scroll-fade");
    if (fade) {
      fade.animate([{ opacity: 0.8 }, { opacity: 0 }], {
        duration,
        easing: "ease-out",
        fill: "forwards",
      });
    }
  }

  function songFileMatches(asset, kind) {
    if (!kind || kind === "none") return false;
    if (kind === "any") return true;
    if (kind === "lead_sheet") {
      return asset.kind === "score_pdf" && /lead/i.test(asset.title);
    }
    if (kind === "score") {
      return asset.kind === "score_pdf" && !/lead|vocal/i.test(asset.title);
    }
    if (kind === "vocal") {
      return asset.kind === "score_pdf" && /vocal/i.test(asset.title);
    }
    if (kind === "chords") {
      return (
        asset.kind === "chordpro" ||
        (asset.kind === "score_pdf" && /chord/i.test(asset.title))
      );
    }
    if (kind === "guitar_tab") return asset.kind === "guitar_tab";
    if (kind === "lyrics") return asset.kind === "lyrics";
    if (kind === "image") return asset.kind === "image";
    return false;
  }

  function findSongFile(assets, kind) {
    if (!Array.isArray(assets) || !assets.length) return null;
    return assets.find((asset) => songFileMatches(asset, kind)) ?? null;
  }

  function alternateSongFile(state, output) {
    if (
      !output?.files?.enabled ||
      (output.honourBlanking !== false && state.blank)
    ) {
      return null;
    }
    const queued =
      state.stagePreview &&
      output.stagePreviews &&
      state.queuedItemIndex != null &&
      state.queuedItemIndex !== state.itemIndex;
    const assets = queued ? state.queuedSongAssets : state.songAssets;
    return (
      findSongFile(assets, output.files.primary) ??
      findSongFile(assets, output.files.fallback)
    );
  }

  function songFileUrl(asset) {
    const url = new URL(
      `/display/song-files/${encodeURIComponent(asset.id)}`,
      window.location.origin,
    );
    if (token) url.searchParams.set("token", token);
    return url.toString();
  }

  function applyAlternateFile(asset) {
    document.querySelectorAll(".slide-video video").forEach((video) => {
      video.pause();
      video.muted = true;
    });
    fileModeActive = true;
    document.body.classList.add("sm-file-mode");
    document.body.classList.remove("blank", "idle", "sm-fading", "sm-text-fading");
    ["mode-image", "mode-tarp"].forEach((name) => document.body.classList.remove(name));
    cancelStinger();
    const key = `${asset.id}:${asset.mime}:${asset.title}`;
    if (key === currentFileKey) return;
    currentFileKey = key;
    fileLayer.textContent = "";
    if (asset.mime.startsWith("image/")) {
      const scroll = document.createElement("div");
      scroll.className = "sm-song-file-scroll";
      const image = document.createElement("img");
      image.src = songFileUrl(asset);
      image.alt = asset.title || "";
      scroll.appendChild(image);
      fileLayer.appendChild(scroll);
    } else {
      const frame = document.createElement("iframe");
      frame.className = "sm-song-file-frame";
      frame.src = songFileUrl(asset);
      frame.title = asset.title || "Song file";
      fileLayer.appendChild(frame);
    }
  }

  function hideAlternateFile() {
    if (!fileModeActive) return;
    fileModeActive = false;
    currentFileKey = "";
    fileLayer.textContent = "";
    document.body.classList.remove("sm-file-mode");
    displayedPageKey = "";
    lastHtml = "";
  }

  function apply(state) {
    const configuredOutput = state.outputs && state.outputs[outputId];
    const ignoreBlanking = configuredOutput?.honourBlanking === false;
    const previewing = Boolean(
      state.stagePreview &&
        configuredOutput?.stagePreviews &&
        state.queuedItemIndex != null &&
        state.queuedItemIndex !== state.itemIndex &&
        Array.isArray(state.queuedPages) &&
        state.queuedPages.length
    );
    document.body.classList.toggle(
      "sm-not-live",
      previewing || (Boolean(state.blank) && ignoreBlanking),
    );
    const alternateFile = alternateSongFile(state, configuredOutput);
    if (alternateFile) {
      applyAlternateFile(alternateFile);
      return;
    }
    hideAlternateFile();
    const queuedPages = state.queuedPages;
    if (
      state.stagePreview &&
      configuredOutput?.stagePreviews &&
      state.queuedItemIndex != null &&
      state.queuedItemIndex !== state.itemIndex &&
      Array.isArray(queuedPages) &&
      queuedPages.length
    ) {
      const queuedItem = state.items?.[state.queuedItemIndex];
      state = {
        ...state,
        pages: queuedPages,
        pageIndex: 0,
        pageCount: queuedPages.length,
        title: state.queuedTitle || queuedItem?.title || state.title,
        mode: queuedItem?.kind || state.mode,
        halfPageMode: false,
        halfPageOffset: 0,
        pagesOutOfDate: false,
      };
    }
    applyOutputConfig(state);
    applyClock(state);
    const page = state.pages && state.pages[state.pageIndex];
    const idle = !page || state.mode === "idle";
    const liveBlank = Boolean(state.blank) && !ignoreBlanking;
    const blank = liveBlank || idle;
    if (blank && playingVideos().length) {
      document.body.classList.add("sm-video-fading");
    }
    document.body.classList.toggle("blank", blank);
    document.body.classList.toggle("idle", idle);
    document.body.classList.toggle(
      "sm-keep-background",
      state.displayConfig?.keepBackgroundOnBlank === true,
    );
    document.body.classList.toggle(
      "mode-image",
      state.mode === "image" || state.mode === "image_list",
    );
    document.body.classList.toggle("mode-tarp", state.mode === "tarp");
    document.body.classList.toggle(
      "hide-bible-verse-numbers",
      state.bibleVerseNumbers === false,
    );
    const pageKey = currentPageKey(state);
    const pageChanged = Boolean(pageKey && displayedPageKey && pageKey !== displayedPageKey);
    const videoPageChange =
      pageChanged &&
      fadeMode !== "none" &&
      fadeMs > 0 &&
      playingVideos().length > 0;
    if (videoPageChange) {
      document.body.classList.add("sm-video-fading");
      fadeOutVideos();
    }
    const tarpPageChange = Boolean(
      pageChanged &&
        page?.html?.includes("tarp-page-root") &&
        root.querySelector(".tarp-page-root"),
    );
    const stinger =
      (target === "full" || target === "two_thirds") &&
      !blank &&
      !previewing &&
      page
        ? page.stinger
        : null;
    const backgroundHtml = target === "main" ? "" : state.background?.render || "";
    const applyBackground = () => {
      if (backgroundHtml === lastBackground) return;
      backgroundLayer.innerHTML = backgroundHtml;
      lastBackground = backgroundHtml;
    };
    const deferBackground = Boolean(pageChanged && stinger && root.innerHTML);
    if (!deferBackground) applyBackground();

    applyVideoPlayback(state, blank, videoPageChange);
    applyBackingTrack(state, configuredOutput, blank, previewing);
    if (!pageChanged) applyVideoSeek(state);
    applyWatermark(state);

    const template = templateFor(state);
    const contentElement = root.querySelector(".sm-content");
    const measuredHeight = contentElement?.getBoundingClientRect().height ?? 0;
    const contentFontSize = contentElement
      ? Number.parseFloat(window.getComputedStyle(contentElement).fontSize || "0")
      : 0;
    const existingHalfWindow = root.querySelector(".sm-half-window");
    const templateElement = root.querySelector(".sm-template");
    const templateStyle = templateElement ? window.getComputedStyle(templateElement) : null;
    const availableHeight = templateElement
      ? Math.max(
          120,
          templateElement.getBoundingClientRect().height -
            (Number.parseFloat(templateStyle?.paddingTop || "0") || 0) -
            (Number.parseFloat(templateStyle?.paddingBottom || "0") || 0),
        )
      : window.innerHeight * 0.78;
    const desiredHalfHeight =
      measuredHeight > 0
        ? measuredHeight +
          (existingHalfWindow ? 0 : (Number.isFinite(contentFontSize) ? contentFontSize : 24) * 0.8)
        : window.innerHeight * 0.65;
    const halfHeight = Math.min(desiredHalfHeight, availableHeight);
    const scrollHeight = Math.min(
      measuredHeight > 0 ? measuredHeight : window.innerHeight * 0.65,
      availableHeight,
    );
    const html = compose(state, template, halfHeight, scrollHeight, availableHeight);
    const sameContent = html === lastHtml && template.css === lastCss;
    const halfMode =
      Boolean(state.halfPageMode) && !blank && !previewing && Boolean(page);

    if (pendingStingerPage && pendingStingerPage === pageKey) {
      if (!blank && !previewing && page) return;
      cancelStinger();
    }
    if (blank || !page || previewing) cancelStinger();
    if (sameContent && pageKey === displayedPageKey) return;
    if (sameContent && pageChanged && !stinger) {
      displayedPageKey = pageKey;
      return;
    }

    const commit = () => {
      if (videoPageChange) finishAllVideoFades();
      applyBackground();
      if (template.css !== lastCss) {
        style.textContent = `${template.css}\n${OUTPUT_CSS}`;
        lastCss = template.css;
      }
      swapHtml(html, tarpPageChange);
      // The video element is replaced with the page HTML. Apply the output's
      // audio setting immediately rather than waiting for the next live
      // snapshot, otherwise the video starts muted and audio can lag by
      // seconds.
      applyVideoPlayback(state, blank);
      applyVideoSeek(state);
      applyRotations();
      markWrappedLines();
      startHalfScroll();
      startPageScroll();
      lastHtml = html;
      displayedPageKey = pageKey;
      // Paint the new text at zero opacity before fading back in.
      requestAnimationFrame(() => {
        requestAnimationFrame(() =>
          document.body.classList.remove("sm-fading", "sm-text-fading"),
        );
      });
    };

    if (pageChanged && stinger && root.innerHTML) {
      playStinger(stinger, pageKey, commit);
      return;
    }
    if (tarpPageChange) {
      commit();
      return;
    }
    if (halfMode) {
      cancelStinger();
      commit();
      return;
    }
    if (pageScrollActive) {
      cancelStinger();
      commit();
      return;
    }

    const effectiveFadeMode = fadeMode === "scroll" ? "template" : fadeMode;
    cancelStinger();
    if (root.innerHTML && effectiveFadeMode !== "none" && fadeMs > 0) {
      document.body.classList.add(effectiveFadeMode === "text" ? "sm-text-fading" : "sm-fading");
      if (fadeTimer) clearTimeout(fadeTimer);
      // Wait for the fade-out to finish before swapping the text. A playing
      // video gets a slightly longer, audible fade.
      fadeTimer = setTimeout(
        commit,
        videoPageChange ? Math.max(fadeMs, VIDEO_STOP_FADE_MS) : fadeMs,
      );
    } else {
      commit();
    }
  }

  function refreshScrollHeight() {
    markWrappedLines();
    const scrollWindow = root.querySelector(".sm-scroll-window");
    if (scrollWindow) fitPageScrollHeight(scrollWindow);
  }

  if (document.fonts) {
    document.fonts.ready.then(refreshScrollHeight).catch(() => undefined);
  }
  window.addEventListener("resize", refreshScrollHeight);

  socket.on("live:snapshot", (state) => {
    lastHeartbeat = Date.now();
    heartbeatReconnectAttempted = false;
    apply(state);
  });
  socket.on("heartbeat", () => {
    lastHeartbeat = Date.now();
    heartbeatReconnectAttempted = false;
  });
  socket.on("connect", () => {
    lastHeartbeat = Date.now();
    heartbeatReconnectAttempted = false;
    document.body.classList.remove("offline");
  });
  socket.on("disconnect", () => document.body.classList.add("offline"));
  socket.on("connect_error", () => document.body.classList.add("offline"));

  window.addEventListener("keydown", (event) => {
    if (event.key === "b" || event.key === "B") {
      document.body.classList.toggle("blank");
    }
  });
})();
