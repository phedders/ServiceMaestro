import type { FastifyInstance } from "fastify";
import { requireAuth, requirePermission } from "../auth.js";
import {
  getBooks,
  getChapter,
  getPassageRange,
  listTranslations,
  reloadBibleCatalog,
} from "../bible.js";
import { parseBibleReference, resolveBibleBook } from "../bible-reference.js";

function int(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function bibleRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/bible/translations", { preHandler: requireAuth }, async () => {
    return { translations: listTranslations() };
  });

  app.get("/api/bible/books", { preHandler: requireAuth }, async (request, reply) => {
    const code = String((request.query as { translation?: string }).translation ?? "");
    const books = getBooks(code);
    if (!books) return reply.code(404).send({ error: "Translation not found" });
    return { books };
  });

  app.get("/api/bible/resolve", { preHandler: requireAuth }, async (request, reply) => {
    const query = request.query as { translation?: string; reference?: string };
    if (!query.translation || !query.reference?.trim()) {
      return reply.code(400).send({ error: "translation and reference are required" });
    }
    const parsed = parseBibleReference(query.reference);
    if (!parsed) {
      return reply.code(400).send({ error: "Could not read that Bible reference" });
    }
    const books = getBooks(query.translation);
    if (!books) return reply.code(404).send({ error: "Translation not found" });
    const book = resolveBibleBook(parsed.bookName, books);
    if (!book) {
      return reply.code(404).send({ error: `Unknown Bible book: ${parsed.bookName}` });
    }
    const chapterPassage = getChapter(query.translation, book.number, parsed.chapter);
    if (!chapterPassage) {
      return reply.code(404).send({
        error: `${book.name} ${parsed.chapter} was not found in this translation`,
      });
    }
    const first = chapterPassage.verses[0]?.number ?? 1;
    const last =
      chapterPassage.verses[chapterPassage.verses.length - 1]?.number ?? first;
    const from = parsed.from ?? first;
    const to = parsed.to ?? last;
    if (from < first || to > last || from > to) {
      return reply.code(400).send({
        error: `${book.name} ${parsed.chapter} has verses ${first}–${last}`,
      });
    }
    const range = to !== from ? `${from}–${to}` : `${from}`;
    return {
      reference: `${book.name} ${parsed.chapter}:${range}`,
      bookNumber: book.number,
      bookName: book.name,
      chapter: parsed.chapter,
      from,
      to,
      fromPart: parsed.fromPart,
      toPart: parsed.toPart,
    };
  });

  app.get("/api/bible/chapter", { preHandler: requireAuth }, async (request, reply) => {
    const query = request.query as { translation?: string; book?: string; chapter?: string };
    const book = int(query.book);
    const chapter = int(query.chapter);
    if (!query.translation || !book || !chapter) {
      return reply.code(400).send({ error: "translation, book and chapter are required" });
    }
    const passage = getChapter(query.translation, book, chapter);
    if (!passage) return reply.code(404).send({ error: "Passage not found" });
    return { passage };
  });

  app.get("/api/bible/passage", { preHandler: requireAuth }, async (request, reply) => {
    const query = request.query as {
      translation?: string;
      book?: string;
      chapter?: string;
      toChapter?: string;
      from?: string;
      to?: string;
    };
    const book = int(query.book);
    const chapter = int(query.chapter);
    if (!query.translation || !book || !chapter) {
      return reply.code(400).send({ error: "translation, book and chapter are required" });
    }
    const toChapter = query.toChapter ? int(query.toChapter) : undefined;
    const from = query.from ? int(query.from) : undefined;
    const to = query.to ? int(query.to) : undefined;
    const passage = getPassageRange(
      query.translation,
      book,
      chapter,
      from ?? undefined,
      toChapter ?? undefined,
      to ?? undefined,
    );
    if (!passage) return reply.code(404).send({ error: "Passage not found" });
    return { passage };
  });

  app.post(
    "/api/bible/reload",
    { preHandler: [requireAuth, requirePermission("bible")] },
    async () => {
      const catalog = reloadBibleCatalog();
      return {
        translations: listTranslations(),
        errors: catalog.errors,
      };
    },
  );
}
