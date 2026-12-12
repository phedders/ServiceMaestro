import { useEffect, useRef, type CSSProperties } from "react";
import type { LiveState } from "@sm/shared";

export function SlidePreview({ live, compact = false }: { live: LiveState; compact?: boolean }) {
  const page = live.pages[live.pageIndex];
  const config = live.displayConfig;
  const contentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    root.querySelectorAll("video").forEach((video) => {
      video.muted = true;
      video.volume = 0;
      video.pause();
    });
  }, [page?.html]);

  return (
    <div
      className={`slide-preview ${compact ? "compact" : ""} ${live.blank ? "blanked" : ""} ${
        live.bibleVerseNumbers === false ? "hide-bible-verse-numbers" : ""
      }`}
      style={
        config
          ? ({
              color: config.textColor,
              fontFamily: config.fontFamily,
              "--sm-text-scale": config.textScale,
            } as CSSProperties)
          : undefined
      }
    >
      <div className="slide-preview-inner">
        {page ? (
          <div
            ref={contentRef}
            className="slide-html"
            dangerouslySetInnerHTML={{ __html: page.html }}
          />
        ) : (
          <div className="slide-empty">
            {live.status === "idle" ? "No live session" : "No pages"}
          </div>
        )}
      </div>
      {live.footer && <div className="slide-preview-footer">{live.footer}</div>}
      {live.blank && <div className="slide-blanked">BLANK</div>}
    </div>
  );
}
