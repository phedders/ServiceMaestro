import { useRef, useState } from "react";
import {
  externalLinkDisplayLabel,
  externalLinkSite,
  type ExternalLinkSearchProvider,
  type ExternalLinkSearchSuggestion,
  type ExternalLinkSite,
  type SongExternalLink,
} from "@sm/shared";
import { api, ApiError } from "../api";

export function ExternalLinkSiteIcon({
  site,
  size = 18,
}: {
  site: ExternalLinkSite;
  size?: number;
}) {
  if (site === "youtube") {
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
        className="external-link-svg youtube"
      >
        <path
          fill="currentColor"
          d="M23 12s0-3.6-.46-5.32a2.72 2.72 0 0 0-1.92-1.92C18.9 4.3 12 4.3 12 4.3s-6.9 0-8.62.46A2.72 2.72 0 0 0 1.46 6.68C1 8.4 1 12 1 12s0 3.6.46 5.32a2.72 2.72 0 0 0 1.92 1.92c1.72.46 8.62.46 8.62.46s6.9 0 8.62-.46a2.72 2.72 0 0 0 1.92-1.92C23 15.6 23 12 23 12Z"
        />
        <path fill="#0d1117" d="M9.75 15.02V8.98L15.5 12l-5.75 3.02Z" />
      </svg>
    );
  }
  if (site === "spotify") {
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        aria-hidden="true"
        className="external-link-svg spotify"
      >
        <circle cx="12" cy="12" r="10" fill="currentColor" />
        <path
          d="M6.6 9.4c3.7-1.1 7.8-.7 10.9 1.1M7.2 12.4c3-.8 6.3-.5 8.9.9M7.9 15.2c2.3-.6 4.8-.3 6.8.7"
          fill="none"
          stroke="#0d1117"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className="external-link-svg other"
    >
      <path
        d="M10.2 13.8a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7l-1.3 1.3M13.8 10.2a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.3-1.3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ExternalLinkButtons({
  links,
  className = "",
}: {
  links: SongExternalLink[];
  className?: string;
}) {
  if (!links.length) return null;
  return (
    <div className={`external-link-buttons ${className}`.trim()}>
      {links.map((link, index) => {
        const site = externalLinkSite(link.url, link.provider);
        const label = externalLinkDisplayLabel(link);
        const openable = /^https?:\/\//i.test(link.url.trim());
        return openable ? (
          <a
            key={`${link.url}:${index}`}
            className="button ghost small external-link-button"
            href={link.url}
            target="_blank"
            rel="noreferrer"
            title={`Open ${label}`}
          >
            <span className={`external-link-button-icon ${site}`}>
              <ExternalLinkSiteIcon site={site} size={15} />
            </span>
            <span>{label}</span>
          </a>
        ) : (
          <span key={`${link.url}:${index}`} className="button ghost small external-link-button">
            <span className={`external-link-button-icon ${site}`}>
              <ExternalLinkSiteIcon site={site} size={15} />
            </span>
            <span>{label}</span>
          </span>
        );
      })}
    </div>
  );
}

const EMPTY_LINK: SongExternalLink = { url: "", label: "", provider: null };

export function SongExternalLinksEditor({
  value,
  onChange,
  songTitle,
  songAuthor,
  label = "External links",
}: {
  value: SongExternalLink[];
  onChange: (links: SongExternalLink[]) => void;
  songTitle?: string;
  songAuthor?: string;
  label?: string;
}) {
  const [provider, setProvider] = useState<ExternalLinkSearchProvider | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<ExternalLinkSearchSuggestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

  async function runSearch(nextProvider: ExternalLinkSearchProvider, nextQuery: string) {
    const seq = ++requestSeq.current;
    setProvider(nextProvider);
    setQuery(nextQuery);
    const clean = nextQuery.trim();
    if (!clean) {
      setSuggestions([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await api.searchSongExternalLinks(nextProvider, clean);
      if (seq !== requestSeq.current) return;
      setSuggestions(result.suggestions);
      if (!result.suggestions.length) {
        setError(`No ${nextProvider === "youtube" ? "YouTube" : "Spotify"} results found`);
      }
    } catch (searchError) {
      if (seq !== requestSeq.current) return;
      setSuggestions([]);
      setError(
        searchError instanceof ApiError
          ? searchError.message
          : `Could not search ${nextProvider === "youtube" ? "YouTube" : "Spotify"}`,
      );
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }

  function openSearch(nextProvider: ExternalLinkSearchProvider) {
    const initial = songTitle?.trim() || songAuthor?.trim() || "";
    void runSearch(nextProvider, initial);
  }

  function closeSearch() {
    requestSeq.current += 1;
    setProvider(null);
    setSuggestions([]);
    setError(null);
    setLoading(false);
  }

  function addSuggestion(suggestion: ExternalLinkSearchSuggestion) {
    if (!value.some((link) => link.url.trim() === suggestion.url)) {
      onChange([
        ...value,
        {
          url: suggestion.url,
          label: suggestion.title,
          provider: suggestion.provider,
        },
      ]);
    }
    closeSearch();
  }

  function updateLink(index: number, patch: Partial<SongExternalLink>) {
    onChange(
      value.map((link, linkIndex) =>
        linkIndex === index ? { ...link, ...patch } : link,
      ),
    );
  }

  function removeLink(index: number) {
    onChange(value.filter((_, linkIndex) => linkIndex !== index));
  }

  return (
    <div className="external-links-field">
      <div className="external-links-heading">
        <span className="field-label">{label}</span>
        <div className="external-links-search-buttons">
          <button
            type="button"
            className={`button ghost small ${provider === "youtube" ? "active" : ""}`}
            onClick={() =>
              provider === "youtube"
                ? closeSearch()
                : openSearch("youtube")
            }
            title="Search YouTube for this song and choose a video"
          >
            <ExternalLinkSiteIcon site="youtube" size={15} />
            Search YouTube
          </button>
          <button
            type="button"
            className={`button ghost small ${provider === "spotify" ? "active" : ""}`}
            onClick={() =>
              provider === "spotify"
                ? closeSearch()
                : openSearch("spotify")
            }
            title="Search Spotify for this song and choose a track"
          >
            <ExternalLinkSiteIcon site="spotify" size={15} />
            Search Spotify
          </button>
        </div>
      </div>

      {provider && (
        <div className="external-link-suggestions" role="listbox">
          <div className="external-link-suggestions-search">
            <span className={`external-link-icon ${provider}`}>
              <ExternalLinkSiteIcon site={provider} size={17} />
            </span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void runSearch(provider, query);
                } else if (event.key === "Escape") {
                  closeSearch();
                }
              }}
              placeholder={`Search ${provider === "youtube" ? "YouTube" : "Spotify"}…`}
              autoFocus
            />
            <button
              type="button"
              className="button small"
              onClick={() => void runSearch(provider, query)}
              disabled={loading || !query.trim()}
            >
              {loading ? "Searching…" : "Search"}
            </button>
            <button
              type="button"
              className="button ghost small"
              onClick={closeSearch}
              title="Close suggestions"
            >
              ✕
            </button>
          </div>
          {error && <p className="external-link-suggestions-error">{error}</p>}
          {loading && suggestions.length === 0 && (
            <p className="muted external-link-suggestions-empty">Searching…</p>
          )}
          {!loading && !error && !suggestions.length && (
            <p className="muted external-link-suggestions-empty">
              Enter a song name and press Search.
            </p>
          )}
          {suggestions.length > 0 && (
            <div className="external-link-suggestion-list">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion.url}
                  type="button"
                  className="external-link-suggestion"
                  role="option"
                  onClick={() => addSuggestion(suggestion)}
                  title={`Add ${suggestion.title}`}
                >
                  {suggestion.thumbnailUrl ? (
                    <img
                      src={suggestion.thumbnailUrl}
                      alt=""
                      loading="lazy"
                      className="external-link-suggestion-thumb"
                    />
                  ) : (
                    <span className={`external-link-icon ${suggestion.provider}`}>
                      <ExternalLinkSiteIcon site={suggestion.provider} size={18} />
                    </span>
                  )}
                  <span className="external-link-suggestion-text">
                    <strong>{suggestion.title}</strong>
                    {suggestion.subtitle && (
                      <small className="muted">{suggestion.subtitle}</small>
                    )}
                  </span>
                  <span className="external-link-suggestion-add">+ Add</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="external-link-list">
        {value.map((link, index) => {
          const site = externalLinkSite(link.url, link.provider);
          const openable = /^https?:\/\//i.test(link.url.trim());
          return (
            <div className="external-link-row" key={index}>
              <span
                className={`external-link-icon ${site}`}
                title={
                  site === "youtube"
                    ? "YouTube"
                    : site === "spotify"
                      ? "Spotify"
                      : "External link"
                }
              >
                <ExternalLinkSiteIcon site={site} size={18} />
              </span>
              <input
                className="external-link-url"
                value={link.url}
                onChange={(event) =>
                  updateLink(index, {
                    url: event.target.value,
                    provider: null,
                  })
                }
                placeholder="https://…"
                aria-label={`External link ${index + 1} URL`}
              />
              <input
                className="external-link-label"
                value={link.label ?? ""}
                onChange={(event) => updateLink(index, { label: event.target.value })}
                placeholder="Label (optional)"
                aria-label={`External link ${index + 1} label`}
              />
              {openable ? (
                <a
                  className="button ghost small external-link-open"
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  title={`Open ${link.label || link.url} in a new tab`}
                >
                  Open
                </a>
              ) : (
                <span className="external-link-open-placeholder" aria-hidden="true" />
              )}
              <button
                type="button"
                className="button ghost small danger-text external-link-remove"
                onClick={() => removeLink(index)}
                title="Remove this external link"
                aria-label={`Remove external link ${index + 1}`}
              >
                ✕
              </button>
            </div>
          );
        })}
      </div>
      <div className="external-link-actions">
        <button
          type="button"
          className="button ghost small"
          onClick={() => onChange([...value, { ...EMPTY_LINK }])}
        >
          + Add link
        </button>
        <span className="hint">
          YouTube, Spotify or any other web link. Multiple links are supported.
        </span>
      </div>
    </div>
  );
}
