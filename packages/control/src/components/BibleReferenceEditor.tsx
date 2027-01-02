import { useEffect, useMemo, useState } from "react";
import {
  formatBibleItemReference,
  type BibleBook,
  type BibleItemReference,
  type BibleLayout,
  type BiblePassage,
  type BibleTranslationInfo,
} from "@sm/shared";
import { api, ApiError } from "../api";
import { BibleLayoutButtons } from "./BibleLayoutButtons";

export function BibleReferenceEditor({
  value,
  onChange,
  disabled = false,
}: {
  value: BibleItemReference;
  onChange: (next: BibleItemReference) => void;
  disabled?: boolean;
}) {
  const [translations, setTranslations] = useState<BibleTranslationInfo[]>([]);
  const [books, setBooks] = useState<BibleBook[]>([]);
  const [chapterPassage, setChapterPassage] = useState<BiblePassage | null>(null);
  const [endPassage, setEndPassage] = useState<BiblePassage | null>(null);
  const [error, setError] = useState("");

  const endChapter = value.toChapter ?? value.chapter;

  function update(patch: Partial<BibleItemReference>) {
    if (disabled) return;
    onChange({ ...value, ...patch });
  }

  useEffect(() => {
    let cancelled = false;
    api
      .bibleTranslations()
      .then((result) => {
        if (cancelled) return;
        setTranslations(result.translations);
        setError("");
      })
      .catch((caught) => {
        if (cancelled) return;
        setError(
          caught instanceof ApiError
            ? caught.message
            : "Could not load Bible translations",
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setBooks([]);
    setChapterPassage(null);
    api
      .bibleBooks(value.translation)
      .then((result) => {
        if (cancelled) return;
        setBooks(result.books);
        setError("");
        const current = result.books.find((book) => book.number === value.book);
        if (current) {
          if (value.bookName !== current.name) {
            update({ bookName: current.name });
          }
        } else if (result.books[0]) {
          const first = result.books[0];
          update({
            book: first.number,
            bookName: first.name,
            chapter: 1,
            toChapter: null,
            from: 1,
            to: 1,
          });
        }
      })
      .catch((caught) => {
        if (cancelled) return;
        setError(
          caught instanceof ApiError
            ? caught.message
            : "Could not load Bible books for this translation",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [value.translation, value.book]);

  useEffect(() => {
    let cancelled = false;
    setChapterPassage(null);
    api
      .bibleChapter(value.translation, value.book, value.chapter)
      .then((result) => {
        if (cancelled) return;
        const passage = result.passage;
        setChapterPassage(passage);
        const first = passage.verses[0]?.number ?? 1;
        const last = passage.verses[passage.verses.length - 1]?.number ?? first;
        const sameChapter = endChapter === value.chapter;
        let from = value.from;
        let to = value.to;
        if (from < first || from > last) from = first;
        if (sameChapter) {
          if (to < first || to > last) to = last;
          if (to < from) to = from;
        }
        if (from !== value.from || to !== value.to) {
          update({ from, to });
        }
      })
      .catch((caught) => {
        if (cancelled) return;
        setError(
          caught instanceof ApiError ? caught.message : "Could not load Bible chapter",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [value.translation, value.book, value.chapter]);

  useEffect(() => {
    if (endChapter === value.chapter) {
      setEndPassage(null);
      return;
    }
    let cancelled = false;
    setEndPassage(null);
    api
      .bibleChapter(value.translation, value.book, endChapter)
      .then((result) => {
        if (cancelled) return;
        const passage = result.passage;
        setEndPassage(passage);
        const first = passage.verses[0]?.number ?? 1;
        const last = passage.verses[passage.verses.length - 1]?.number ?? first;
        const to = value.to < first || value.to > last ? first : value.to;
        if (to !== value.to) update({ to });
      })
      .catch((caught) => {
        if (cancelled) return;
        setError(
          caught instanceof ApiError ? caught.message : "Could not load end chapter",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [value.translation, value.book, endChapter]);

  const book = books.find((entry) => entry.number === value.book);
  const chapterCount = Math.max(
    book?.chapters ?? 0,
    value.chapter,
    value.toChapter ?? value.chapter,
  );
  const bookOptions = useMemo(() => {
    if (!books.length) {
      return [
        {
          number: value.book,
          name: value.bookName || `Book ${value.book}`,
          chapters: chapterCount,
        },
      ];
    }
    if (books.some((entry) => entry.number === value.book)) return books;
    return [
      ...books,
      {
        number: value.book,
        name: value.bookName || `Book ${value.book}`,
        chapters: chapterCount,
      },
    ];
  }, [books, value.book, value.bookName, chapterCount]);
  const translationOptions = useMemo(() => {
    if (translations.some((entry) => entry.code === value.translation)) {
      return translations;
    }
    return [
      ...translations,
      {
        code: value.translation,
        name: value.translationName || value.translation,
        shortName: value.translationName || value.translation,
        schema: "json" as const,
        books: 0,
        verses: 0,
        copyright: null,
      },
    ];
  }, [translations, value.translation, value.translationName]);
  const startVerses = chapterPassage?.verses ?? [];
  const endVerses =
    endChapter === value.chapter
      ? startVerses
      : endPassage?.verses ?? [];
  const fallbackStart = startVerses.length
    ? startVerses
    : [{ number: value.from, text: "" }];
  const fallbackEnd = endVerses.length
    ? endVerses
    : [{ number: value.to, text: "" }];

  return (
    <div className="bible-item-editor">
      <div className="bible-item-editor-grid">
        <label>
          Translation
          <select
            value={value.translation}
            disabled={disabled}
            onChange={(event) => {
              const code = event.target.value;
              const selected = translations.find((entry) => entry.code === code);
              update({
                translation: code,
                translationName: selected?.shortName || selected?.name || code,
              });
            }}
          >
            {translationOptions.map((entry) => (
              <option key={entry.code} value={entry.code} title={entry.name}>
                {entry.shortName}
              </option>
            ))}
          </select>
        </label>
        <label>
          Book
          <select
            value={value.book}
            disabled={disabled}
            onChange={(event) => {
              const number = Number(event.target.value);
              const selected = books.find((entry) => entry.number === number);
              update({
                book: number,
                bookName: selected?.name || `Book ${number}`,
                chapter: 1,
                toChapter: null,
                from: 1,
                to: 1,
              });
            }}
          >
            {bookOptions.map((entry) => (
              <option key={entry.number} value={entry.number}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Start chapter
          <select
            value={value.chapter}
            disabled={disabled}
            onChange={(event) => {
              const chapter = Number(event.target.value);
              const toChapter =
                value.toChapter && value.toChapter >= chapter ? value.toChapter : null;
              update({ chapter, toChapter, from: 1, to: 1 });
            }}
          >
            {Array.from({ length: chapterCount }, (_, index) => index + 1).map(
              (number) => (
                <option key={number} value={number}>
                  {number}
                </option>
              ),
            )}
          </select>
        </label>
        <label>
          End chapter
          <select
            value={endChapter}
            disabled={disabled}
            onChange={(event) => {
              const nextEnd = Number(event.target.value);
              update({
                toChapter: nextEnd === value.chapter ? null : nextEnd,
                to: nextEnd === value.chapter ? value.from : 1,
              });
            }}
          >
            {Array.from(
              { length: Math.max(1, chapterCount - value.chapter + 1) },
              (_, index) => value.chapter + index,
            ).map((number) => (
              <option key={number} value={number}>
                {number}
              </option>
            ))}
          </select>
        </label>
        <label>
          From verse
          <select
            value={value.from}
            disabled={disabled}
            onChange={(event) => {
              const from = Number(event.target.value);
              update({
                from,
                ...(endChapter === value.chapter && value.to < from ? { to: from } : {}),
              });
            }}
          >
            {fallbackStart.map((verse) => (
              <option key={verse.number} value={verse.number}>
                {verse.number}
              </option>
            ))}
          </select>
        </label>
        <label>
          To verse
          <select
            value={value.to}
            disabled={disabled}
            onChange={(event) => update({ to: Number(event.target.value) })}
          >
            {fallbackEnd.map((verse) => (
              <option key={verse.number} value={verse.number}>
                {verse.number}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="bible-action-options">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={value.includeReference}
            disabled={disabled}
            onChange={(event) => update({ includeReference: event.target.checked })}
          />
          Include reference
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={value.separateReference}
            disabled={disabled || !value.includeReference}
            onChange={(event) => update({ separateReference: event.target.checked })}
          />
          Separate title/reference page
        </label>
        <BibleLayoutButtons
          value={value.layout}
          onChange={(layout: BibleLayout) => update({ layout })}
        />
      </div>
      <span className="hint">
        {error ||
          `${formatBibleItemReference(value)} · Saving updates the cached pages from the Bible module.`}
      </span>
    </div>
  );
}
