import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

function tempEnvironment(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const emptyEnv = path.join(dir, "empty.env");
  const config = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(config, "{}\n");
  return { dir, emptyEnv, config };
}

test("stores extensible song external links and parses search suggestions", () => {
  const { dir, emptyEnv, config } = tempEnvironment("sm-song-links-");
  const script = `
    const { default: Fastify } = await import("fastify");
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { songRoutes } = await import(base + "routes/songs.js");
    const { setlistRoutes } = await import(base + "routes/setlists.js");
    const { buildSetlistExport } = await import(base + "setlist-transfer.js");
    const {
      parseSongExternalLinks,
      parseYouTubeSearchHtml,
      parseSpotifySearchResponse,
      serializeSongExternalLinks,
    } = await import(base + "external-links.js");

    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const cookie = COOKIE_NAME + "=" + createSession(admin.id).token;
    const app = Fastify();
    await app.register(songRoutes);
    await app.register(setlistRoutes);
    const request = async (method, url, payload) => {
      const response = await app.inject({
        method,
        url,
        headers: {
          cookie,
          ...(payload ? { "content-type": "application/json" } : {}),
        },
        ...(payload ? { payload: JSON.stringify(payload) } : {}),
      });
      return {
        status: response.statusCode,
        body: response.body ? JSON.parse(response.body) : null,
      };
    };

    const links = [
      { url: "https://www.youtube.com/watch?v=abc123", label: "YouTube video", provider: "youtube" },
      { url: "https://open.spotify.com/track/xyz789", label: "Spotify track", provider: "spotify" },
      { url: "https://example.com/chords", label: "Chord chart" },
    ];
    const created = await request("POST", "/api/songs", {
      title: "Link test",
      lyrics: "line one",
      externalLinks: links,
    });
    const fetched = await request("GET", "/api/songs/" + created.body.song.id);
    const updated = await request("PATCH", "/api/songs/" + created.body.song.id, {
      externalLinks: [links[0], { url: "https://example.com/other", label: "Other" }],
    });
    const invalid = await request("POST", "/api/songs", {
      title: "Bad link",
      lyrics: "line one",
      externalLinks: [{ url: "not-a-url" }],
    });
    const badProvider = await request(
      "GET",
      "/api/songs/external-links/search?provider=vimeo&q=test",
    );
    const setlistLinks = [
      { url: "https://open.spotify.com/playlist/pl123", label: "Sunday playlist", provider: "spotify" },
      { url: "https://www.youtube.com/playlist?list=ytpl456", label: "YouTube playlist", provider: "youtube" },
    ];
    const createdSetlist = await request("POST", "/api/setlists", {
      name: "Linked set list",
      serviceDate: "2026-12-31",
      externalLinks: setlistLinks,
    });
    const fetchedSetlist = await request("GET", "/api/setlists/" + createdSetlist.body.setlist.id);
    const updatedSetlist = await request("PATCH", "/api/setlists/" + createdSetlist.body.setlist.id, {
      externalLinks: [setlistLinks[0]],
    });
    const exportedSetlist = buildSetlistExport(createdSetlist.body.setlist.id, false).manifest;
    const setlistId = createdSetlist.body.setlist.id;
    const addedSong = await request("POST", "/api/setlists/" + setlistId + "/items", {
      kind: "song",
      songId: created.body.song.id,
    });
    const itemId = addedSong.body.setlist.items[0].id;
    const overrideLinks = [
      { url: "https://www.youtube.com/watch?v=alt123", label: "Alternate example", provider: "youtube" },
    ];
    const overrideSet = await request("PATCH", "/api/setlists/" + setlistId + "/items/" + itemId, {
      externalLinksOverride: overrideLinks,
    });
    const fetchedOverride = await request("GET", "/api/setlists/" + setlistId);
    const exportedOverride = buildSetlistExport(setlistId, false).manifest.items[0]
      .externalLinksOverride;
    const clearedOverride = await request(
      "PATCH",
      "/api/setlists/" + setlistId + "/items/" + itemId,
      { externalLinksOverride: [] },
    );
    const inheritedOverride = await request(
      "PATCH",
      "/api/setlists/" + setlistId + "/items/" + itemId,
      { externalLinksOverride: null },
    );

    const persisted = db
      .prepare("SELECT external_links_json FROM songs WHERE id = ?")
      .get(created.body.song.id);
    const roundTrip = parseSongExternalLinks(serializeSongExternalLinks(links));
    const youtube = parseYouTubeSearchHtml(
      '<script>var ytInitialData = {"contents":{"a":{"videoRenderer":{"videoId":"vid123456","title":{"runs":[{"text":"Amazing Grace"}]},"ownerText":{"runs":[{"text":"Church Music"}]}}},"b":{"playlistRenderer":{"playlistId":"pl123","title":{"simpleText":"Worship Playlist"},"shortBylineText":{"runs":[{"text":"Church Music"}]}}}}};</script>',
    );
    const spotify = parseSpotifySearchResponse({
      tracks: {
        items: [
          {
            name: "Amazing Grace",
            artists: [{ name: "Artist" }],
            album: { name: "Hymns", images: [{ url: "https://img.example/a.jpg" }] },
            external_urls: { spotify: "https://open.spotify.com/track/abc" },
          },
        ],
      },
      playlists: {
        items: [
          {
            name: "Sunday Worship",
            owner: { display_name: "Church" },
            tracks: { total: 12 },
            images: [{ url: "https://img.example/playlist.jpg" }],
            external_urls: { spotify: "https://open.spotify.com/playlist/pl1" },
          },
        ],
      },
    });

    console.log(JSON.stringify({
      createdStatus: created.status,
      createdLinks: created.body.song.externalLinks,
      fetchedLinks: fetched.body.song.externalLinks,
      updatedLinks: updated.body.song.externalLinks,
      invalidStatus: invalid.status,
      badProviderStatus: badProvider.status,
      setlistLinks: {
        createdStatus: createdSetlist.status,
        created: createdSetlist.body.setlist.externalLinks,
        fetched: fetchedSetlist.body.setlist.externalLinks,
        updated: updatedSetlist.body.setlist.externalLinks,
        exported: exportedSetlist.setlist.externalLinks,
      },
      overrideLinks: {
        set: overrideSet.body.setlist.items[0].externalLinksOverride,
        fetched: fetchedOverride.body.setlist.items[0].externalLinksOverride,
        exported: exportedOverride,
        cleared: clearedOverride.body.setlist.items[0].externalLinksOverride,
        inherited: inheritedOverride.body.setlist.items[0].externalLinksOverride,
      },
      persisted: persisted.external_links_json,
      roundTrip,
      youtube,
      spotify,
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: config,
      SM_DATA_DIR: dir,
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.createdStatus, 201);
  assert.deepEqual(data.createdLinks, [
    { url: "https://www.youtube.com/watch?v=abc123", label: "YouTube video", provider: "youtube" },
    { url: "https://open.spotify.com/track/xyz789", label: "Spotify track", provider: "spotify" },
    { url: "https://example.com/chords", label: "Chord chart", provider: null },
  ]);
  assert.deepEqual(data.fetchedLinks, data.createdLinks);
  assert.deepEqual(data.updatedLinks, [
    { url: "https://www.youtube.com/watch?v=abc123", label: "YouTube video", provider: "youtube" },
    { url: "https://example.com/other", label: "Other", provider: null },
  ]);
  assert.equal(data.invalidStatus, 400);
  assert.equal(data.badProviderStatus, 400);
  assert.deepEqual(data.setlistLinks.created, [
    { url: "https://open.spotify.com/playlist/pl123", label: "Sunday playlist", provider: "spotify" },
    { url: "https://www.youtube.com/playlist?list=ytpl456", label: "YouTube playlist", provider: "youtube" },
  ]);
  assert.deepEqual(data.setlistLinks.fetched, data.setlistLinks.created);
  assert.deepEqual(data.setlistLinks.updated, [
    { url: "https://open.spotify.com/playlist/pl123", label: "Sunday playlist", provider: "spotify" },
  ]);
  assert.deepEqual(data.setlistLinks.exported, data.setlistLinks.updated);
  assert.deepEqual(data.overrideLinks.set, [
    { url: "https://www.youtube.com/watch?v=alt123", label: "Alternate example", provider: "youtube" },
  ]);
  assert.deepEqual(data.overrideLinks.fetched, data.overrideLinks.set);
  assert.deepEqual(data.overrideLinks.exported, data.overrideLinks.set);
  assert.deepEqual(data.overrideLinks.cleared, []);
  assert.equal(data.overrideLinks.inherited, null);
  assert.equal(data.roundTrip.length, 3);
  assert.deepEqual(data.youtube[0], {
    provider: "youtube",
    title: "Amazing Grace",
    subtitle: "Church Music",
    url: "https://www.youtube.com/watch?v=vid123456",
    thumbnailUrl: "https://i.ytimg.com/vi/vid123456/mqdefault.jpg",
  });
  assert.deepEqual(data.youtube[1], {
    provider: "youtube",
    title: "Worship Playlist",
    subtitle: "Playlist · Church Music",
    url: "https://www.youtube.com/playlist?list=pl123",
    thumbnailUrl: null,
  });
  assert.deepEqual(data.spotify[0], {
    provider: "spotify",
    title: "Amazing Grace",
    subtitle: "Artist · Hymns",
    url: "https://open.spotify.com/track/abc",
    thumbnailUrl: "https://img.example/a.jpg",
  });
  assert.deepEqual(data.spotify[1], {
    provider: "spotify",
    title: "Sunday Worship",
    subtitle: "Playlist · Church · 12 tracks",
    url: "https://open.spotify.com/playlist/pl1",
    thumbnailUrl: "https://img.example/playlist.jpg",
  });
});

test("live session advertises set-list changes and refreshes items without changing the page queue", () => {
  const { dir, emptyEnv, config } = tempEnvironment("sm-live-refresh-");
  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { live } = await import(base + "live.js");
    const now = new Date().toISOString();
    const lyrics = "line one\\nline two\\nline three";
    for (const [id, title] of [["refresh-song-a", "Song A"], ["refresh-song-b", "Song B"]]) {
      db.prepare(
        "INSERT INTO songs (id, title, lyrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      ).run(id, title, lyrics, now, now);
    }
    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("refresh-set", "Refresh set", "2026-12-31", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("refresh-item-a", "refresh-set", 0, "song", "refresh-song-a", "Song A", 4);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, song_id, title, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("refresh-item-b", "refresh-set", 1, "song", "refresh-song-b", "Song B", 4);

    const started = live.start("refresh-set", "live");
    const onB = live.command({ type: "goto", itemIndex: 1 });
    const pagesBefore = onB.pages.map((page) => page.html);

    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, title, content, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run("refresh-item-c", "refresh-set", 1, "text", "New text", "New text content", 4);
    db.prepare("UPDATE setlist_items SET position = 2 WHERE id = ?").run("refresh-item-b");
    db.prepare("UPDATE setlist_items SET title = ? WHERE id = ?").run(
      "Song B revised",
      "refresh-item-b",
    );

    const stale = live.getState();
    const refreshed = live.refreshItems();
    const after = live.getState();

    console.log(JSON.stringify({
      startedCount: started.refreshChangeCount,
      staleCount: stale.refreshChangeCount,
      staleItems: stale.items.map((item) => item.title),
      refreshed: {
        itemIndex: refreshed.itemIndex,
        pageIndex: refreshed.pageIndex,
        pageCount: refreshed.pageCount,
        title: refreshed.title,
        items: refreshed.items.map((item) => item.title),
        pagesChanged:
          JSON.stringify(refreshed.pages.map((page) => page.html)) !==
          JSON.stringify(pagesBefore),
        refreshChangeCount: refreshed.refreshChangeCount,
      },
      afterCount: after.refreshChangeCount,
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: config,
      SM_DATA_DIR: dir,
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.startedCount, 0);
  assert.equal(data.staleCount, 2);
  assert.deepEqual(data.staleItems, ["Song A", "Song B"]);
  assert.deepEqual(data.refreshed, {
    itemIndex: 2,
    pageIndex: 0,
    pageCount: 1,
    title: "Song B",
    items: ["Song A", "New text", "Song B revised"],
    pagesChanged: false,
    refreshChangeCount: 0,
  });
  assert.equal(data.afterCount, 0);
});
