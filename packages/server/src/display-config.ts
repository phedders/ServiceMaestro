import {
  DEFAULT_DISPLAY_THEMES,
  displayBackgroundSchema,
  displayThemeSchema,
  SMART_WRAP_MODULES,
} from "@sm/shared";
import type {
  DisplayBackground,
  DisplayConfig,
  DisplayTheme,
  SmartWrapModule,
} from "@sm/shared";
import { db } from "./db.js";

interface Row {
  font_family: string;
  text_color: string;
  text_scale: number;
  font_size_unit: string | null;
  background_json: string | null;
  background_opacity: number | null;
  keep_background_on_blank: number | null;
  max_lines: number;
  max_words: number;
  smart_page_splits: number;
  smart_wrap_min_words: number;
  smart_wrap_modules: string | null;
  lower_third_image_max_height_percent: number;
  lower_third_image_padding: number;
  lower_third_font_family: string | null;
  lower_third_text_scale: number | null;
  themes_json: string | null;
}

function parseDisplayThemes(value: string | null | undefined): DisplayTheme[] {
  if (!value) return DEFAULT_DISPLAY_THEMES.map((theme) => ({ ...theme }));
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return DEFAULT_DISPLAY_THEMES.map((theme) => ({ ...theme }));
    const themes: DisplayTheme[] = [];
    for (const entry of parsed) {
      const result = displayThemeSchema.safeParse(entry);
      if (result.success) themes.push(result.data);
    }
    return themes.length
      ? themes
      : DEFAULT_DISPLAY_THEMES.map((theme) => ({ ...theme }));
  } catch {
    return DEFAULT_DISPLAY_THEMES.map((theme) => ({ ...theme }));
  }
}

function parseSmartWrapModules(value: string | null | undefined): SmartWrapModule[] {
  if (!value) return [...SMART_WRAP_MODULES];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [...SMART_WRAP_MODULES];
    const modules = parsed.filter(
      (entry): entry is SmartWrapModule =>
        typeof entry === "string" &&
        (SMART_WRAP_MODULES as readonly string[]).includes(entry),
    );
    return [...new Set(modules)];
  } catch {
    return [...SMART_WRAP_MODULES];
  }
}

function parseDisplayBackground(value: string | null | undefined): DisplayBackground {
  if (!value) return { type: "none" };
  try {
    const parsed = displayBackgroundSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : { type: "none" };
  } catch {
    return { type: "none" };
  }
}

export function getDisplayConfig(): DisplayConfig {
  const row = db
    .prepare(
      `SELECT font_family, text_color, text_scale, font_size_unit, background_json,
              background_opacity, keep_background_on_blank, max_lines, max_words, smart_page_splits, smart_wrap_min_words,
              smart_wrap_modules, lower_third_image_max_height_percent,
              lower_third_image_padding, lower_third_font_family, lower_third_text_scale,
              themes_json
       FROM display_config WHERE id = 'default'`,
    )
    .get() as Row | undefined;
  return {
    fontFamily: row?.font_family ?? '"Clear Sans", "Segoe UI", system-ui, -apple-system, sans-serif',
    textColor: row?.text_color ?? "#ffffff",
    textScale: row?.text_scale ?? 1,
    fontSizeUnit: row?.font_size_unit === "vmin" ? "vmin" : "responsive",
    background: parseDisplayBackground(row?.background_json),
    backgroundOpacity:
      row && Number.isFinite(row.background_opacity)
        ? Math.min(1, Math.max(0, Number(row.background_opacity)))
        : 1,
    keepBackgroundOnBlank: row ? Boolean(row.keep_background_on_blank) : false,
    maxLines: row?.max_lines ?? 4,
    maxWords: row?.max_words ?? 90,
    smartPageSplits: row ? Boolean(row.smart_page_splits) : true,
    smartWrapMinWords: row?.smart_wrap_min_words ?? 15,
    smartWrapModules: parseSmartWrapModules(row?.smart_wrap_modules),
    lowerThirdImageMaxHeightPercent: row?.lower_third_image_max_height_percent ?? 30,
    lowerThirdImagePadding: row?.lower_third_image_padding ?? 48,
    lowerThirdFontFamily:
      row?.lower_third_font_family ??
      row?.font_family ??
      '"Clear Sans", "Segoe UI", system-ui, -apple-system, sans-serif',
    lowerThirdTextScale: row?.lower_third_text_scale ?? row?.text_scale ?? 1,
    themes: parseDisplayThemes(row?.themes_json),
  };
}

export function saveDisplayConfig(config: DisplayConfig): DisplayConfig {
  db.prepare(
    `INSERT INTO display_config
       (id, font_family, text_color, text_scale, font_size_unit, background_json,
        background_opacity, keep_background_on_blank, max_lines, max_words, smart_page_splits, smart_wrap_min_words, smart_wrap_modules,
        lower_third_image_max_height_percent, lower_third_image_padding,
        lower_third_font_family, lower_third_text_scale, themes_json, updated_at)
     VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET font_family = excluded.font_family, text_color = excluded.text_color,
       text_scale = excluded.text_scale, font_size_unit = excluded.font_size_unit,
       background_json = excluded.background_json,
       background_opacity = excluded.background_opacity,
       keep_background_on_blank = excluded.keep_background_on_blank,
       max_lines = excluded.max_lines,
       max_words = excluded.max_words, smart_page_splits = excluded.smart_page_splits,
       smart_wrap_min_words = excluded.smart_wrap_min_words,
       smart_wrap_modules = excluded.smart_wrap_modules,
       lower_third_image_max_height_percent = excluded.lower_third_image_max_height_percent,
       lower_third_image_padding = excluded.lower_third_image_padding,
       lower_third_font_family = excluded.lower_third_font_family,
       lower_third_text_scale = excluded.lower_third_text_scale,
       themes_json = excluded.themes_json,
       updated_at = excluded.updated_at`,
  ).run(
    config.fontFamily,
    config.textColor,
    config.textScale,
    config.fontSizeUnit,
    JSON.stringify(config.background),
    config.backgroundOpacity,
    config.keepBackgroundOnBlank ? 1 : 0,
    config.maxLines,
    config.maxWords,
    config.smartPageSplits ? 1 : 0,
    config.smartWrapMinWords,
    JSON.stringify(config.smartWrapModules),
    config.lowerThirdImageMaxHeightPercent,
    config.lowerThirdImagePadding,
    config.lowerThirdFontFamily,
    config.lowerThirdTextScale,
    JSON.stringify(config.themes ?? DEFAULT_DISPLAY_THEMES),
    new Date().toISOString(),
  );
  return getDisplayConfig();
}
