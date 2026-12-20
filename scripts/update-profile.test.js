import assert from "node:assert/strict";
import test from "node:test";
import { parseStringPromise } from "xml2js";
import { instagramOgAvatarUrl, musicFallback, normaliseBook, parseHistoryCard, readAppleMusic, readLetterboxd, renderAppleMusic, renderBookCurrent, renderBookTile, renderFilmTile, shouldRefreshInstagram, signalPresentation, staleInstagramData, stars } from "./update-profile.js";
import { parseEdition, publicGoodreads, refreshGoodreadsMetadata } from "./goodreads-fallback.js";

test("Apple Music owns its delay note without increasing card height", () => {
  const svg = renderAppleMusic({ title: "Example", artist: "Artist", album: "Example - Single", source: "apple-history", playbackState: "recent" }, null);
  assert.match(svg, /height="270" viewBox="0 0 860 270"/);
  assert.match(svg, /updates may be delayed , not live/);
  assert.match(svg, /<g transform="translate\(0 -19\)"><rect x="357" y="211"/);
  assert.match(svg, />Example · Single<\/tspan>/);
  assert.match(svg, /font-style="italic">a little behind the beat/);
  assert.match(svg, /y="48"[^>]*>OPEN IN APPLE MUSIC/);
  const unavailable = renderAppleMusic({ title: "Waiting", artist: "", source: "unavailable", playbackState: "unknown" }, null);
  assert.match(unavailable, /history paused · reconnect to resume/);
});
import { ratingMood } from "./rating-colors.js";
import { dataChanged, freshnessMarkup, readingBadgeLabel, recordFeedChecks, renderReadingBadge, readSource, requireRssChannel } from "./update-profile.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const now = Date.parse("2026-09-20T12:00:00.000Z");

test("unverified history and preview tracks cannot survive as actual playback", () => {
  for (const source of ["apple-history", "music-app-preview", "unavailable"]) {
    const safe = musicFallback({ title: "The Abyss", source, observedAt: "2026-09-20T11:59:30Z" }, now);
    assert.equal(safe.source, "unavailable");
    assert.equal(safe.isNowPlaying, false);
    assert.doesNotMatch(renderAppleMusic(safe, null), /The Abyss|RECENTLY PLAYED|NOW PLAYING/);
  }
});

test("Music.app observations are retained but stale playback is not advertised as live", () => {
  const previous = { source: "music-app", title: "Confirmed song", playbackState: "playing", observedAt: "2026-09-20T11:59:30Z" };
  assert.equal(musicFallback(previous, now).isNowPlaying, true);
  const stale = musicFallback(previous, now + 5 * 60_000);
  assert.equal(stale.title, "Confirmed song");
  assert.equal(stale.isNowPlaying, false);
  assert.equal(stale.playbackState, "stopped");
  assert.equal(musicFallback({ ...previous, observedAt: "invalid" }, now).source, "unavailable");
});

test("scheduled music refresh does not reuse the disputed UID without explicit reconnection", async (t) => {
  const originalEvent = process.env.MUSIC_EVENT_JSON;
  const originalUid = process.env.APPLE_MUSIC_HISTORY_UID;
  t.after(() => {
    for (const [key, value] of [["MUSIC_EVENT_JSON", originalEvent], ["APPLE_MUSIC_HISTORY_UID", originalUid]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  delete process.env.MUSIC_EVENT_JSON;
  delete process.env.APPLE_MUSIC_HISTORY_UID;
  const result = await readAppleMusic({ source: "apple-history", title: "The Abyss" });
  assert.equal(result.data.source, "unavailable");
  process.env.MUSIC_EVENT_JSON = JSON.stringify({ state: "stopped" });
  assert.equal((await readAppleMusic({ source: "apple-history", title: "The Abyss" })).data.source, "unavailable");
});

test("history card parsing rejects error cards rather than promoting them to songs", () => {
  assert.throws(() => parseHistoryCard('<svg><text>Reconnect Apple Music</text></svg>'), /track metadata/);
  assert.deepEqual(parseHistoryCard('<h1 class="song-title text-gray-500">Song &amp; Song</h1><h2 class="song-artist">Artist</h2>'), { title: "Song & Song", artist: "Artist" });
});

test("Goodreads RSS preserves all twenty quarter-star increments end to end", async () => {
  const fractions = ["", "¼", "½", "¾"];
  for (let quarters = 1; quarters <= 20; quarters += 1) {
    const rating = quarters / 4;
    const feed = await parseStringPromise(`<item><title>Example</title><user_rating>${rating}</user_rating></item>`);
    const book = normaliseBook(feed.item);
    assert.equal(book.rating, rating);
    const expected = "★".repeat(Math.floor(rating)) + fractions[quarters % 4];
    assert.equal(stars(book.rating), expected);
    const svg = renderBookTile(book, null, 0);
    assert.equal((svg.match(/<clipPath id="rating-star-/g) || []).length, 5);
    for(let i=0;i<5;i++) assert.ok(svg.includes(`id="rating-star-${i}"><rect width="${20*Math.max(0,Math.min(1,rating-i))}" height="20"`));
    assert.ok(!/[¼½¾]/.test(svg));
    assert.ok(svg.includes(`>${rating}</text>`));
    assert.ok(svg.includes(`aria-label="${rating} out of 5 stars"`));
    await parseStringPromise(svg);
  }
});

test("missing and invalid ratings do not become fabricated stars", () => {
  for (const value of [undefined, null, "", "not rated", -1, 6, Infinity, NaN]) {
    assert.equal(normaliseBook({ user_rating: [value] }).rating, 0);
    assert.equal(stars(value), "unrated");
  }
  assert.equal(stars(3.3), "3.3 ★");
  assert.equal(stars(3.5), "★★★½"); // Letterboxd's half stars remain unchanged.
});

test("quarter-star colours use the actual rating without rounding up", () => {
  assert.equal(ratingMood(2.75).color, "#ff9f9a");
  assert.equal(ratingMood(3.25).color, "#ffe58c");
  assert.equal(ratingMood(3.75).color, "#8edfd4");
  assert.equal(ratingMood(4.25).color, "#8edfd4");
});

test("signal reflects the last actual feed change, not the last scheduled check", () => {
  const changedAt = "2026-09-20T11:50:00.000Z";
  assert.deepEqual(signalPresentation(changedAt, new Date(now)), {
    fresh: true,
    datetime: changedAt,
    fallback: "10 minutes ago",
  });
  assert.equal(signalPresentation(changedAt, new Date(now + 5 * 60_000)).fresh, false);
  assert.equal(signalPresentation("not a date", new Date(now)).fallback, "awaiting a signal");
  assert.equal(signalPresentation("2026-09-20T12:01:00.000Z", new Date(now)).fresh, false);
});

test("mobile timestamp fallback stays relative with singular and plural units", () => {
  for (const [minutes, expected] of [[0, "just now"], [1, "1 minute ago"], [52, "52 minutes ago"], [60, "1 hour ago"], [120, "2 hours ago"], [1440, "1 day ago"], [2880, "2 days ago"]]) {
    const at = new Date(now - minutes * 60_000).toISOString();
    assert.equal(signalPresentation(at, new Date(now)).fallback, expected);
  }
  const markup = freshnessMarkup(new Date(now - 52 * 60_000).toISOString(), { checkedAt: new Date(now - 60_000).toISOString() }, new Date(now));
  assert.match(markup, />52 minutes ago<\/relative-time>/);
  assert.match(markup, />1 minute ago<\/relative-time>/);
});

test("Instagram refresh is elapsed-time based, not tied to a five-minute UTC window", () => {
  const cached = "data:image/jpeg;base64,abc";
  assert.equal(shouldRefreshInstagram({ avatarHash: "abc" }, cached, now), true);
  assert.equal(shouldRefreshInstagram({ lastSuccessAt: "2026-09-19T12:01:00.000Z" }, cached, now), false);
  assert.equal(shouldRefreshInstagram({ lastSuccessAt: "2026-09-19T11:59:00.000Z" }, cached, now), true);
  assert.equal(shouldRefreshInstagram({ lastSuccessAt: "2026-09-18T00:00:00.000Z", lastAttemptAt: "2026-09-20T10:00:00.000Z" }, cached, now), false);
  assert.equal(shouldRefreshInstagram({ lastSuccessAt: "2026-09-18T00:00:00.000Z", lastAttemptAt: "2026-09-20T05:00:00.000Z" }, cached, now), false);
  assert.equal(shouldRefreshInstagram({ lastAttemptAt: "2026-09-19T12:00:00.000Z" }, cached, now), true);
});

test("a failed Instagram retry preserves the last verified avatar hash", () => {
  const previous = { username: "hnitch", avatarHash: "verified-avatar-hash" };
  assert.deepEqual(staleInstagramData(previous, "data:image/jpeg;base64,abc", "2026-09-20T12:00:00.000Z"), {
    ...previous,
    lastAttemptAt: "2026-09-20T12:00:00.000Z",
  });
});

test("Instagram metadata uses the named profile and a constrained image host", () => {
  const title = '<meta property="og:title" content="hn (&#064;hnitch) &#x2022; Instagram photos and videos" />';
  assert.equal(instagramOgAvatarUrl(`${title}<meta property="og:image" content="https://scontent.cdninstagram.com/avatar.jpg?x=1&amp;y=2" />`), "https://scontent.cdninstagram.com/avatar.jpg?x=1&y=2");
  assert.equal(instagramOgAvatarUrl(`${title}<meta property="og:image" content="https://example.com/avatar.jpg" />`), null);
  assert.equal(instagramOgAvatarUrl('<meta property="og:title" content="Someone else" /><meta property="og:image" content="https://scontent.cdninstagram.com/avatar.jpg" />'), null);
});

test("current-book card handles percentage-only progress", () => {
  const svg = renderBookCurrent({
    title: "Verity",
    author: "Colleen Hoover",
    progress: { page: null, total: null, percent: 23, source: "shortcut" },
  }, null);
  assert.match(svg, /23% read/);
  assert.match(svg, /VIEW ON GOODREADS ↗/);
  assert.doesNotMatch(svg, /null/);
});

test("finished-book card separates source publication facts from personal reading facts", () => {
  const svg = renderBookTile({
    title: "A Very Long Book Title That Needs Space to Wrap Beside Its Publication Details",
    author: "Example Author",
    pages: 341,
    readAt: "2026-09-20T00:00:00Z",
    published: "2018",
    averageRating: 4.28,
    rating: 2,
    review: "",
  }, null, 0);
  assert.match(svg, /published 2018/);
  assert.match(svg, /GR avg 4\.28/);
  assert.match(svg, /341p · read Sep 2026/);
  assert.match(svg, /M632 65v52/);
  assert.doesNotMatch(svg, /published Sep 2026/);
  assert.match(renderBookTile({ title: "Example", published: "2026-10-12" }, null, 1), /published Oct 2026/);
  const current = renderBookCurrent({ title: "Example", published: "2026-10-12", averageRating: 4.28, pages: 341 }, null);
  assert.match(current, /341 pages · Oct 2026 · GR avg 4\.28/);
});

test("Letterboxd uses the general opening and switches the label on release day", async () => {
  const url = "https://letterboxd.com/film/example/";
  const undated = "https://letterboxd.com/film/undated/";
  const listings = (url, general) => `<meta property="og:url" content="${url}">
    <script type="application/ld+json">{"@type":"Movie","url":"${url}","dateCreated":"2026-10-03"}</script>
    <section id="tab-panel-releases-by-date">
      <h3 class="release-table-title">Premiere</h3>
      <div class="release-table"><div class="cell"><h5 class="date">03 Oct 2026</h5></div></div>
      <h3 class="release-table-title">Theatrical limited</h3>
      <div class="release-table"><div class="cell"><h5 class="date">30 Oct 2026</h5></div></div>
      ${general ? `<h3 class="release-table-title">Theatrical</h3>
        <div class="release-table">
          <div class="cell"><h5 class="date">20 Nov 2026</h5></div>
          <div class="cell"><h5 class="date">19 Nov 2026</h5></div>
        </div>` : ""}
    </section>`;
  const rss = (rewatch = "") => `<rss><channel>
    <item><title>Example</title><link>https://letterboxd.com/hnitch/film/example/${rewatch}</link>
      <letterboxd:rewatch>${rewatch ? "Yes" : "No"}</letterboxd:rewatch>
      <letterboxd:filmYear>2026</letterboxd:filmYear><letterboxd:watchedDate>2026-11-12</letterboxd:watchedDate>
    </item><item><title>Undated film</title><link>https://letterboxd.com/hnitch/film/undated/</link>
      <letterboxd:filmYear>2026</letterboxd:filmYear>
    </item></channel></rss>`;
  const requests = [];
  const checkedAt = new Date("2026-11-18T15:30:00Z");
  const previous = { recent: [{ link: url, released: "2026-10-03" }] };
  const { data, metadataChecks } = await readLetterboxd(previous, { [url]: checkedAt.toISOString() }, async target => {
    requests.push(target);
    return target.endsWith("/rss/") ? rss() : listings(target, target === url);
  }, checkedAt);
  assert.equal(requests.length, 3);
  assert.equal(data.recent[0].releaseDate, "2026-11-19");
  assert.equal(data.recent[0].releaseUpcoming, true);
  assert.equal(data.recent[1].releaseDate, undefined);
  assert.match(renderFilmTile(data.recent[0], null, 0), /releases Nov 2026/);
  assert.match(renderFilmTile(data.recent[1], null, 1), />2026<\/text>/);
  const previousRequestCount = requests.length;
  const again = await readLetterboxd(data, metadataChecks, async target => {
    requests.push(target);
    return rss("1/");
  }, new Date("2026-11-18T16:00:00Z"));
  assert.deepEqual(requests.slice(previousRequestCount), ["https://letterboxd.com/hnitch/rss/"]);
  assert.equal(again.data.recent[0].releaseDate, "2026-11-19");
  assert.match(renderFilmTile(again.data.recent[0], null, 0), /released Nov 2026/);
  assert.match(renderFilmTile(again.data.recent[0], null, 0), /↻ rewatched/);
  for (const film of data.recent) assert.doesNotMatch(renderFilmTile(film, null, 0), /↻ rewatched/);
  assert.equal(again.metadataChecks[undated], metadataChecks[undated]);
});

test("rewatch cards compare distinct dated diary logs for the same film", async () => {
  const log = (slug, entry, day, rewatch, rating) => `<item><title>Film</title>
    <link>https://letterboxd.com/hnitch/film/${slug}/${entry}</link>
    <letterboxd:rewatch>${rewatch}</letterboxd:rewatch>
    <letterboxd:watchedDate>${day}</letterboxd:watchedDate>
    <letterboxd:memberRating>${rating}</letterboxd:memberRating></item>`;
  const current = log("example", "1/", "2026-11-21", "Yes", 5);
  async function read(earlier) {
    const feed = `<rss><channel>${current}${current}${log("other", "", "2026-11-20", "No", 1)}${earlier}</channel></rss>`;
    const { data } = await readLetterboxd(null, {}, async url => url.endsWith("/rss/") ? feed : "");
    return data.recent[0];
  }
  const film = await read(log("example", "", "2026-11-14", "No", 4.5));
  assert.deepEqual(film.rewatchStats, {logged: 2, partial: false, daysApart: 7, previousRating: 4.5});
  const fullCard = renderFilmTile(film, null, 0);
  assert.match(fullCard, /2 logged watches · 7 days apart/);
  assert.match(fullCard, />4\.5 → 5</);
  assert.match(renderFilmTile({...film, rating: 4}, null, 0), />4\.5 → 4</);
  for (const rating of [4.5, 0]) {
    assert.doesNotMatch(renderFilmTile({...film, rating}, null, 0), / → |last time/);
  }
  assert.match(fullCard, /viewBox="0 0 860 220"/);
  const partial = await read(log("example", "", "2026-11-21", "Yes", ""));
  const card = renderFilmTile(partial, null, 0);
  assert.match(card, /2\+ logged watches · same day/);
  assert.doesNotMatch(card, / → |last time/);
  const noHistory = await read(log("example", "", "2026-02-31", "No", 1));
  assert.equal(noHistory.rewatchStats, undefined);
  assert.doesNotMatch(renderFilmTile(noHistory, null, 0), /logged watches/);
});

test("Letterboxd uses a series' first air date when its release listings are empty", async () => {
  const { data } = await readLetterboxd(null, {}, async target => {
    if (target.endsWith("/rss/")) return `<rss><channel><item><title>Series</title>
      <link>https://letterboxd.com/hnitch/film/series/</link><letterboxd:filmYear>2026</letterboxd:filmYear>
      <tmdb:tvId>123</tmdb:tvId></item></channel></rss>`;
    if (target === "https://letterboxd.com/film/series/") return '<meta property="og:url" content="https://letterboxd.com/film/series/">';
    assert.equal(target, "https://www.themoviedb.org/tv/123");
    return `<script type="application/ld+json">
      {"@type":"TVSeries","url":"https://www.themoviedb.org/tv/123-series","startDate":"2026-10-07T00:00:00Z"}
    </script>`;
  }, new Date("2026-11-15T00:00:00Z"));
  assert.equal(data.recent[0].releaseDate, "2026-10-07");
});

test("reading badge adapts without introducing an external image dependency", async () => {
  assert.equal(readingBadgeLabel(null), "between books , allegedly");
  assert.equal(readingBadgeLabel({ title: "A Book" }), "currently reading , probably");
  for (const book of [null, { title: "A Book" }]) {
    const svg = renderReadingBadge(book);
    assert.match(svg, /height="28"/);
    assert.match(svg, /rx="14"/);
    assert.doesNotMatch(svg, /<image|<script|shields\.io/);
    await parseStringPromise(svg);
  }
});

test("review link cue is visible without changing card height or inventing a written review", () => {
  const written = renderBookTile({ title: "Book", review: "beautiful prose", rating: 3.25 }, null, 0);
  assert.match(written, /read full review ↗/);
  assert.match(written, /width="860" height="242"/);
  const unwritten = renderBookTile({ title: "Book", review: "" }, null, 0);
  assert.match(unwritten, /view on Goodreads ↗/);
  assert.doesNotMatch(unwritten, /read full review ↗/);
});

test("a rated book with a review placeholder shows both the score and the placeholder", () => {
  const book = normaliseBook({ title: ["Book"], user_rating: ["3.75"], user_review: ["RTC..."] });
  assert.equal(book.review, "");
  const svg = renderBookTile(book, null, 0);
  assert.match(svg, /aria-label="3\.75 out of 5 stars"/);
  assert.match(svg, />RTC\.\.\.<\/text>/);
  assert.doesNotMatch(svg, /rating pending|read (?:the )?full review/);
});

test("check timestamps advance independently of content changes", () => {
  const at = new Date(now).toISOString();
  const source = { goodreads: { current: null, recent: [] }, letterboxd: { recent: [] }, appleMusic: {}, instagram: { username: "hnitch", avatarHash: "a" } };
  const checks = recordFeedChecks({}, { goodreads: { checkStatus: "ok" } }, new Date(now));
  assert.equal(checks.checkedAt, at);
  assert.equal(checks.sources.goodreads.lastSuccessAt, at);
  assert.equal(dataChanged({ ...source, feedChecks: {} }, { ...source, feedChecks: checks }), false);
  assert.equal(dataChanged(source, { ...source, goodreads: { current: { title: "New book" }, recent: [] } }), true);
});

test("failed, paused, and cached sources cannot receive invented success timestamps", () => {
  const oldAt = "2026-09-19T12:00:00.000Z";
  const old = { sources: { goodreads: { checkedAt: oldAt, lastSuccessAt: oldAt } } };
  const checks = recordFeedChecks(old, {
    goodreads: { checkStatus: "delayed" },
    appleMusic: { checkStatus: "paused" },
    instagram: { checkStatus: "delayed-cached", data: { lastAttemptAt: oldAt, lastSuccessAt: "2026-09-18T12:00:00Z" } },
    letterboxd: { checkStatus: "ok" },
  }, new Date(now));
  assert.equal(checks.sources.goodreads.lastSuccessAt, oldAt);
  assert.equal(checks.sources.goodreads.checkedAt, new Date(now).toISOString());
  assert.equal(checks.sources.appleMusic.lastSuccessAt, null);
  assert.equal(checks.sources.appleMusic.checkedAt, null);
  assert.equal(checks.sources.instagram.checkedAt, oldAt);
  assert.equal(checks.sources.instagram.status, "delayed");
  const markup = freshnessMarkup(oldAt, checks, new Date(now));
  assert.doesNotMatch(markup.replace(/<[^>]*>/g, ""), /delayed|paused/);
  assert.match(markup, /Goodreads delayed; Instagram delayed; Apple Music paused/);
  assert.match(markup, /signal-delayed/);
  assert.equal((markup.match(/<br\/>/g) || []).length, 2); // GitHub's kbd line-height needs a small inter-line gap.
  assert.doesNotMatch(markup, /width="100%"|<table/);
});

test("freshness strip handles first run and separate healthy check and change clocks", () => {
  assert.match(freshnessMarkup(null, null, new Date(now)), /awaiting first check/);
  const changedAt = "2026-09-19T12:00:00.000Z";
  const checks = recordFeedChecks({}, { goodreads: { checkStatus: "ok" } }, new Date(now));
  const markup = freshnessMarkup(changedAt, checks, new Date(now));
  assert.match(markup, /signal-idle/);
  assert.match(markup, /signal-fresh/);
  assert.match(markup, new RegExp(`datetime="${changedAt}"`));
  assert.match(markup, new RegExp(`datetime="${checks.checkedAt}"`));
  assert.match(markup, /content change/);
  assert.match(markup, /feeds checked/);
});

test("upstream failures keep fallback rendering but report delayed checks", async () => {
  const failing = async () => { throw new Error("test source unavailable"); };
  const books = { current: null, recent: [] };
  const result = await readSource("goodreads", failing, { goodreads: books });
  assert.equal(result.data, books);
  assert.equal(result.checkStatus, "delayed");
  assert.equal(result.fresh, false);
  const music = await readSource("appleMusic", failing, {});
  assert.equal(music.fresh, true); // Rewrite the honest fallback card.
  assert.equal(music.checkStatus, "delayed"); // Never advertise a successful poll.
  const paused = await readSource("appleMusic", async () => ({ data: {}, checkStatus: "paused" }), {});
  assert.equal(paused.checkStatus, "paused");
});

test("HTML and malformed source responses cannot clear a shelf or fake healthy checks", () => {
  for (const feed of [{}, { html: {} }, { rss: {} }, { rss: { channel: [""] } }]) {
    assert.throws(() => requireRssChannel(feed), /valid RSS channel/);
  }
  assert.doesNotThrow(() => requireRssChannel({ rss: { channel: [{ title: ["Shelf"] }] } }));
});

test("hero heading uses portable outlines, retaining the accessible title and dimensions", async () => {
  const svg = await fs.readFile(new URL("../assets/hero.svg", import.meta.url), "utf8");
  assert.match(svg, /width="880" height="300"/);
  assert.match(svg, /data-typeface="HelveticaNeue-MediumItalic"/);
  assert.match(svg, /aria-label="hii , i'm hn"/);
  assert.match(svg, /<path d="M/);
  assert.doesNotMatch(svg, /@font-face|font-size="57" font-weight="700"/);
  await parseStringPromise(svg);
});

test("cached rendering keeps both timestamps and the compact strip without increasing card counts", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "hnitch-status-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "assets/activity"), { recursive: true });
  await fs.mkdir(path.join(root, "data"));
  const repo = new URL("../", import.meta.url);
  const snapshot = JSON.parse(await fs.readFile(new URL("data/activity.json", repo), "utf8"));
  snapshot.feedChecks = recordFeedChecks({}, { goodreads: { checkStatus: "ok" } }, new Date(now));
  const data = JSON.stringify(snapshot);
  await fs.writeFile(path.join(root, "data/activity.json"), data);
  await fs.copyFile(new URL("README.md", repo), path.join(root, "README.md"));
  await fs.copyFile(new URL("data/book-notes.json", repo), path.join(root, "data/book-notes.json"));
  await fs.copyFile(new URL("data/manual-book-tags.json", repo), path.join(root, "data/manual-book-tags.json"));
  execFileSync(process.execPath, [fileURLToPath(new URL("update-profile.js", import.meta.url)), "--render-cached"], { cwd: root });
  assert.equal(await fs.readFile(path.join(root, "data/activity.json"), "utf8"), data);
  const readme = await fs.readFile(path.join(root, "README.md"), "utf8");
  assert.ok(readme.includes(`datetime="${snapshot.updatedAt}"`));
  assert.ok(readme.includes(`datetime="${snapshot.feedChecks.checkedAt}"`));
  assert.equal((readme.match(/alt="Read:/g) || []).length, snapshot.goodreads.recent.length);
  assert.equal((readme.match(/alt="Watched:/g) || []).length, snapshot.letterboxd.recent.length);
  assert.match(readme, /reading-status\.svg\?v=/);
  assert.match(readme, /<!-- PROFILE-FRESHNESS:END -->\s*<\/div>\s*<br\/>\s*<!-- GOODREADS-FEED:START -->/);
  assert.doesNotMatch(readme, /img\.shields\.io\/badge\/currently/);
  assert.match(readme, /src="https:\/\/raw\.githubusercontent\.com\/hnitch\/hnitch\/main\/assets\/activity\/goodreads-1\.svg\?v=[a-f0-9]+"/);
  const finished = snapshot.goodreads.recent[0];
  await fs.writeFile(path.join(root, "data/book-editions.json"), JSON.stringify({ [finished.bookId]: { total: 777 } }));
  execFileSync(process.execPath, [fileURLToPath(new URL("update-profile.js", import.meta.url)), "--render-cached"], { cwd: root });
  const corrected = JSON.parse(await fs.readFile(path.join(root, "data/activity.json"), "utf8"));
  assert.equal(corrected.goodreads.recent[0].pages, 777);
  assert.notEqual(corrected.updatedAt, snapshot.updatedAt); // An edition change is visible on the card.
  assert.deepEqual(corrected.feedChecks, snapshot.feedChecks);
  assert.match(await fs.readFile(path.join(root, "assets/activity/goodreads-1.svg"), "utf8"), /777p/);
});

test("wrapped waiting title has breathing room before its playback explanation", () => {
  const svg = renderAppleMusic(musicFallback(), null);
  const headingLines = [...svg.matchAll(/<tspan x="356" y="(\d+)">/g)].map(m => Number(m[1]));
  const subtitle = svg.match(/<text[^>]*font-size="(\d+)"[^>]*><tspan x="357" y="(\d+)">no verified playback available/);
  assert.equal(headingLines.length, 2);
  assert.ok(subtitle, "the waiting explanation is visible");
  const subtitleTop = Number(subtitle[2]) - Number(subtitle[1]);
  assert.ok(subtitleTop - Math.max(...headingLines) >= 14, "keep a clear gap after the wrapped title");
  assert.ok(192 - Number(subtitle[2]) >= 20, "keep space above the status pill too");
});

test("Goodreads preserves an RTC placeholder with emoji and accepts a later written review", async () => {
 const { goodreadsReview } = await import('./goodreads-fallback.js');
 for (const text of ['rtc 🤭', 'R. T. C. ✨', 'review to come 🫶🏽']) {
  assert.deepEqual(goodreadsReview(text), { review: '', reviewPlaceholder: text });
 }
 const book = { title: 'Book', rating: null, ratingSource: 'unavailable', displayRating: 4.3 };
 const pending = renderBookTile({ ...book, review: 'rtc 🤭' }, null, 0);
 assert.match(pending, />rtc 🤭<\/text>/);
 assert.match(pending, />view on Goodreads ↗<\/text>/);
 assert.doesNotMatch(pending, /read (?:the )?full review|>4\.3<\/text>/);
 assert.match(pending, /fill="#8edfd4"/);
 const review = 'RTC was my placeholder. I loved every page once I got past the opening.';
 assert.deepEqual(goodreadsReview(review), { review });
 const written = renderBookTile({ ...book, review, reviewPlaceholder: 'rtc 🤭' }, null, 0);
 assert.match(written, />read the full review ↗<\/text>/);
 assert.doesNotMatch(written, />rtc 🤭<\/text>/);
});

test('explicit conversational scores match the displayed star range and reject conflicts', async () => {
 const {statedFractionalRating: score}=await import('./goodreads-fallback.js');
 assert.equal(score('which is why i’m keeping this at a 4.5 for now.',4),4.5);
 const cached = {title:'Book',ratingSource:'unavailable',displayRating:4.6,review:'i’m keeping this at a 4.5 for now.'};
 assert.match(renderBookTile(cached,null,0),/>4\.5<\/text>/);
 assert.equal(cached.ratingSource,'unavailable');
 assert.equal(score("i'm very happy with my 4.25 stars and will absolutely be picking up the sequel",4),4.25);
 assert.equal(score("i'm happy with my 4.25 stars for the last book",4),null);
 assert.equal(score("i'm happy with my 4.25 stars. i give this 4.5 stars.",4),null);
 assert.equal(score('i give this book a 3.75!',3),3.75);
 assert.equal(score('my overall rating is 4.25/5',4),4.25);
 assert.equal(score('i am giving this a 4.5 out of 10',4),null);
 assert.equal(score('i give this 4.5/50',4),null);
 assert.equal(score('i rate this 4.5. my final rating is 4.75 stars.',4),null);
 assert.equal(score('the sequel deserves a 4.5 for now',4),null);
 assert.equal(score('i’m keeping this at a 4.5 for now',3),null);
});

test('public Goodreads fallback moves a finished book and preserves full review without guessing ambiguous fractions', async () => {
 const {parsePublicGoodreads}=await import('./goodreads-fallback.js');
 const previous={current:{bookId:'1',title:'Book',pages:266,review:'',rating:0,progress:{page:134}},recent:[]};
 const profile='<div id="shelves"><a href="?shelf=currently-reading">currently-reading (0)</a></div>';
 const updates=`<table class="newsfeedUpdates"><tr class="update" data-timestamp="October 28, 2026 07:32"><td><div class="updateAction"><a href="/user/show/178629903-haarshaan">haarshaan</a> rated a book ${[10,10,10,10,6].map(n=>`<span class="staticStar p${n}"></span>`).join('')}</div><a class="bookTitle" href="/book/show/1-book">Book</a></td></tr><tr class="update no_border"><td><span id="reviewTextContainer9"><span id="freeTextContainerreview9">short</span><span id="freeTextreview9">Full review<br>with context.</span><a data-text-id="9">more</a></span></td></tr></table>`;
 const {bookNoteKey}=await import('./book-notes.js');
 const observed=new Set();
 const cached={bookId:'99',title:'Earlier',review:'Cached review'};
 const result=parsePublicGoodreads(profile,updates,{...previous,recent:[cached]},[],observed);
 assert.deepEqual([...observed],[bookNoteKey(result.recent[0])]);
 assert.ok(result.recent.some(book=>book.bookId===cached.bookId));
 assert.ok(!observed.has(bookNoteKey(cached)));
 assert.equal(result.current,null);assert.equal(result.recent[0].rating,null);
 assert.equal(result.recent[0].ratingSource,"unavailable");
 assert.equal(result.recent[0].displayRating,4.6);
 const unknownExact=renderBookTile(result.recent[0],null,0);
 assert.match(unknownExact,/id="rating-star-4"/);
 assert.doesNotMatch(unknownExact,/rating pending|>4\.6<\/text>/);
 const exactReview=updates.replace('Full review<br>with context.', "The previous book was a 4.5 star for me. I'm keeping this at 4.75 rather than giving it the full five stars.");
 const explicit=parsePublicGoodreads(profile,exactReview,previous).recent[0];
 assert.equal(explicit.rating,4.75);
 assert.equal(explicit.ratingSource,'review-text');
 assert.equal(parsePublicGoodreads(profile,updates.replace('Full review<br>with context.','The previous book was a 4.5 star for me.'),previous).recent[0].rating,null);
 assert.equal(parsePublicGoodreads(profile,updates.replace('Full review<br>with context.',"I'm giving this 4.25 stars."),previous).recent[0].rating,4.25);
 assert.equal(parsePublicGoodreads(profile,updates.replace('Full review<br>with context.',"I'm giving this 3.75 stars."),previous).recent[0].rating,null);
 for(const rating of [4.25,4.5,4.75]) {
  const exact={current:{...previous.current,rating,ratingSource:"numeric-feed"},recent:[]};
  assert.equal(parsePublicGoodreads(profile,updates,exact).recent[0].rating,rating);
 }
 assert.equal(result.recent[0].review,'Full review with context.');assert.equal(result.recent[0].pages,266);
 assert.equal(result.recent[0].progress,undefined);
 const withoutReview=updates.replace(/<tr class="update no_border">.*?<\/tr>/, '<tr class="feedFooterReview" id="update_comment_stuff_Review9"><td></td></tr>');
 const ratedOnly=parsePublicGoodreads(profile,withoutReview.replace('p6','p10'),previous).recent[0];
 assert.equal(ratedOnly.rating,5);
 assert.equal(ratedOnly.review,'');
 assert.equal(ratedOnly.link,'https://www.goodreads.com/review/show/9');
 assert.throws(()=>parsePublicGoodreads('<title>Sign in</title>',updates,previous));
 const quarterStar = parsePublicGoodreads(profile, updates.replace('p6', 'p3'), previous);
 assert.equal(quarterStar.current, null);
 assert.equal(quarterStar.recent[0].rating, null);
 assert.equal(quarterStar.recent[0].displayRating, 4.3);
 assert.equal(quarterStar.recent[0].readAt, 'October 28, 2026 07:32');
 assert.equal(parsePublicGoodreads(profile, updates.replace('p6','p3').replace('Full review<br>with context.', "I'm giving this 4.25 stars."), previous).recent[0].rating, 4.25);
 const unknown = parsePublicGoodreads(profile, updates.replace('p6', 'p99'), previous);
 assert.equal(unknown.current, null);
 assert.equal(unknown.recent[0].rating, null);
 assert.equal(unknown.recent[0].displayRating, undefined);
 assert.match(renderBookTile(unknown.recent[0], null, 0), />rated on Goodreads<\/text>/);
 assert.throws(()=>parsePublicGoodreads(profile,updates.replace('/user/show/178629903-haarshaan','/user/show/999'),previous));
});

test('public fallback imports a new current edition from the profile page', async()=>{
 const profile='<div id="shelves"><a href="?shelf=currently-reading">currently-reading (1)</a></div><div id="currentlyReadingReviews"><a class="bookTitle" href="/book/show/456-new">New book</a></div>';
 const updates='<table class="newsfeedUpdates"><tr class="update" data-timestamp="2026-10-29"><td><div class="updateAction"><a href="/user/show/178629903">haarshaan</a> rated a book '+Array(5).fill('<span class="staticStar p10"></span>').join('')+'</div><a class="bookTitle" href="/book/show/123-old">Old book</a></td></tr><tr class="update no_border"><td id="reviewTextContainer9"><span id="freeTextreview9">Loved it.</span></td></tr></table>';
 const state = {
  b: {
   __typename: 'Book', legacyId: 456, title: 'New book', titleComplete: 'New book (Series, #2)',
   webUrl: 'https://www.goodreads.com/book/show/456', primaryContributorEdge: {node: {__ref: 'a'}},
   details: {numPages: 390, publicationTime: Date.parse('2026-10-12')}, work: {__ref: 'w'},
  },
  w: {__typename: 'Work', stats: {averageRating: 4.42}, details: {publicationTime: Date.parse('2026-09-12')}},
  a: {name: 'Author'},
 };
 const html = `<script id="__NEXT_DATA__">${JSON.stringify({props: {pageProps: {apolloState: state}}})}</script>
   <script type="application/ld+json">{"@type":"Book","name":"Other book","aggregateRating":{"ratingValue":1.2}}</script>`;
 let requests=0;
 const result=await publicGoodreads(profile,updates,{current:null,recent:[{bookId:'123',title:'Old book'}]},async id=>{requests++;assert.equal(id,'456');return parseEdition(html,id);});
 assert.equal(requests,1);assert.equal(result.current.title,'New book');assert.equal(result.current.pages,390);assert.equal(result.current.rating,0);assert.equal(result.recent[0].review,'Loved it.');
 assert.equal(result.current.averageRating, 4.42);
 assert.equal(result.current.published, '2026-10-12');
 assert.ok(result.current.readingSessionId);
 const again=await publicGoodreads(profile,updates,result,async()=>{throw Error('unexpected fetch');});
 assert.equal(again.current.readingSessionId,result.current.readingSessionId);
 const reread=await publicGoodreads(profile,updates,{current:null,recent:[result.current,...result.recent]},async()=>{throw Error('unexpected fetch');});
 assert.notEqual(reread.current.readingSessionId,result.current.readingSessionId);
 assert.equal(reread.current.progress,undefined);
 assert.throws(()=>parseEdition(html,'789'),/mismatched/);
});

test("Goodreads enriches an existing read receipt and retains confirmed facts during an outage", async () => {
  const book = { bookId: "123", pages: 450, published: "2026", averageRating: null, readAt: "2026-11-05", rating: 3.75 };
  const shelf = { current: null, recent: [book] };
  const { data, metadataChecks } = await refreshGoodreadsMetadata(shelf, shelf, async id => {
    assert.equal(id, book.bookId);
    return { pages: 420, published: "2026-10-08", averageRating: 4.13, rating: 0 };
  }, { now: new Date("2026-11-12") });
  assert.deepEqual(data.recent[0], { ...book, published: "2026-10-08", averageRating: 4.13 });
  let requests = 0;
  const unavailable = async () => {
    requests++;
    throw Error("Edition page temporarily unavailable");
  };
  const again = await refreshGoodreadsMetadata(shelf, data, unavailable, {
    checks: metadataChecks, now: new Date("2026-11-12T12:00:00Z"),
  });
  assert.equal(requests, 0);
  assert.deepEqual(again, { data, metadataChecks });
  const delayed = await refreshGoodreadsMetadata(shelf, data, unavailable, {
    checks: metadataChecks, now: new Date("2026-11-13T12:00:00Z"),
  });
  assert.equal(requests, 1);
  assert.deepEqual(delayed.data, data);
  assert.equal(dataChanged({ goodreads: data, metadataChecks }, { goodreads: delayed.data, metadataChecks: delayed.metadataChecks }), false);
});

test("the card keeps a short reaction alongside its RTC sign-off", () => {
  const book = {title: "Steelborn", review: "not sure how i feel about this one… rtc", rating: 2};
  for (const ending of ["… rtc", ". review to come", " RTC 🤭"]) {
    const card = renderBookTile({...book, review: "not sure how i feel about this one" + ending}, null, 0);
    assert.match(card, />not sure how i feel<\/text>/);
    assert.match(card, />rtc<\/text>/);
    assert.match(card, />view on Goodreads ↗<\/text>/);
  }
  const edited = renderBookTile({...book, review: "the ending finally won me over"}, null, 0);
  assert.match(edited, />the ending finally won me over<\/text>/);
  assert.doesNotMatch(edited, />rtc<\/text>/);
});

test("Apple Music visibility survives refreshes while the preview stays renderable", async () => {
  const {musicSection} = await import('./update-profile.js');
  const music = {title:"Example",artist:"Artist",playbackState:"recent"};
  const readme = "<!-- SOCIAL-DIRECTORY:START --><!-- SOCIAL-DIRECTORY:END -->\nFilms\n<!-- APPLE-MUSIC-FEED:START -->\n<!-- APPLE-MUSIC-FEED:END -->\nDiscord";
  const hidden = musicSection(readme,music,"hide");
  assert.doesNotMatch(hidden, /<br|<a |apple-music\.svg/);
  assert.match(hidden, /stalk-no-music\.svg/);
  assert.equal(musicSection(hidden,{...music,title:"New song"}),hidden);
  assert.match(renderAppleMusic(music,null), /Example/);
  const shown = musicSection(hidden,{...music,title:"New song"},"show");
  assert.match(shown, /last played New song by Artist/);
  assert.match(shown, /stalk\.svg/);
  assert.doesNotMatch(shown, /music widget hidden/);
});

test("manual tag edits preserve RTC, survive a rerender, and expire with the source review", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"profile-tags-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const repo = new URL("../",import.meta.url);
  for(const file of ["data","assets","README.md"])await fs.cp(new URL(file,repo),path.join(dir,file),{recursive:true});
  const file=path.join(dir,"data/activity.json");
  const snapshot=JSON.parse(await fs.readFile(file));
  snapshot.goodreads.recent[0].review="still deciding… rtc";
  await fs.writeFile(file,JSON.stringify(snapshot));
  const run=(mode,edit)=>execFileSync(process.execPath,[fileURLToPath(new URL("update-profile.js",import.meta.url)),mode],{
    cwd:dir,stdio:"pipe",env:{...process.env,REVIEW_TAG_EDIT:JSON.stringify(edit)}});
  const editor=async()=>JSON.parse(await fs.readFile(path.join(dir,"assets/activity/review-tags.json")));
  run("--render-cached");
  const [book]=await editor();
  const edit={key:book.key,before:book.labels,labels:["undecided for now"]};
  run("--edit-tags",edit);run("--render-cached");
  assert.deepEqual((await editor())[0].labels,edit.labels);
  assert.deepEqual((await editor())[0].history,[book.labels]);
  assert.notEqual(JSON.parse(await fs.readFile(file)).updatedAt,snapshot.updatedAt);
  const mobile=await fs.readFile(path.join(dir,"assets/activity/goodreads-1-mobile.svg"),"utf8");
  assert.match(mobile,/undecided for now/);
  assert.match(mobile,/>rtc<\/text>/);
  const html=await fs.readFile(path.join(dir,"README.md"),"utf8");
  assert.match(html,/<picture><source media="\(max-width: 767px\)" srcset="[^"]+goodreads-1-mobile.svg/);
  assert.doesNotMatch(html,/<picture>[^<]*<picture>/);
  assert.match(await fs.readFile(path.join(dir,"assets/activity/goodreads-1.svg"),"utf8"),/>rtc<\/text>/);
  assert.throws(()=>run("--edit-tags",edit));
  snapshot.goodreads.recent[0].review="the ending won me over";
  await fs.writeFile(file,JSON.stringify(snapshot));run("--render-cached");
  assert.deepEqual((await editor())[0].labels,["the ending won me over"]);
  assert.throws(()=>run("--edit-tags",edit));

  const [current] = await editor();
  const extended = {key: current.key, before: current.labels, labels: ["a".repeat(21), "b".repeat(21), "c".repeat(22)]};
  assert.throws(() => run("--edit-tags", {...extended, labels: [...extended.labels.slice(0,2), "c".repeat(23)]}));
  run("--edit-tags", extended);
  assert.deepEqual((await editor())[0].labels, extended.labels);
});

test("manual Goodreads reads bypass caches and compare review text independently of shelf order", async () => {
  const {readGoodreadsRss,reviewTextChanged} = await import("./update-profile.js");
  const urls=[];
  await readGoodreadsRss("123", async (url,options)=>{
    assert.equal(options.bypassCache,true);
    assert.equal(new URL(url).searchParams.get("refresh"),"123");
    urls.push(url);
    return "<rss><channel><title>Goodreads</title></channel></rss>";
  });
  assert.equal(urls.length,3);
  const note={bookId:"1",review:"",reviewPlaceholder:"rtc"},other={bookId:"2",review:"another review"};
  const before={recent:[note,other]};
  assert.equal(reviewTextChanged(before,{recent:[other,{...note,rating:5}]}),false);
  assert.equal(reviewTextChanged(before,{recent:[{...note,review:"my full review"},other]}),true);
  assert.equal(reviewTextChanged(before,{recent:[{bookId:"1",review:""}]}),true);
});

test('finished cards rank all candidates before truncation and preserve known dates across edits',async()=>{
  const {finishedShelf}=await import('./finished-books.js');
  const book=day=>({bookId:String(day),title:'Book '+day,readAt:`2026-11-${day}`,review:'review'});
  const old=book(10),latest=book(29),second=book(22),third=book(18),fourth=book(13);
  const previous=finishedShelf([latest,second,third,fourth,old]);
  const shelf=finishedShelf([{...old,readAt:'',review:'rewritten'},second,third,fourth,latest],previous);
  assert.deepEqual(shelf.recent.map(b=>b.bookId),['29','22','18','13']);
  assert.deepEqual(shelf.earlier.map(b=>b.readAt),['2026-11-10']);
  assert.equal(shelf.earlier[0].review,undefined);
});

test("visible signal ignores hidden plays, out-of-view books, and expired diary rows", () => {
  const a={goodreads:{recent:[]},letterboxd:{recent:[]},musicStatus:{enabled:false},appleMusic:{title:"a"}};
  const b={goodreads:{recent:[],earlier:[{title:"old"}]},letterboxd:{recent:[],history:[{rating:4}]},musicStatus:{enabled:false},appleMusic:{title:"b"}};
  assert.equal(dataChanged(a,b),false);
  assert.equal(dataChanged(b,{...b,musicStatus:{enabled:true}}),true);
  assert.equal(dataChanged({...b,musicStatus:{}},{...b,musicStatus:{},appleMusic:{title:"b",observedAt:"now",position:6}}),false);
});

test("music outages, repeats and intentional hides are independent",async()=>{
  const {observeMusic,musicChoice,visible}=await import("./music-status.js");
  const song={title:"Track",artist:"Artist",source:"apple-history"};
  const snapshot={musicStatus:{enabled:true,autoHide:true},appleMusic:song};
  const observe=(h,checkStatus)=>snapshot.musicStatus=observeMusic(snapshot,{checkStatus,data:song},new Date(h*3600000));
  observe(0,"ok");observe(24,"ok");
  assert.ok(song.stale);assert.ok(visible(snapshot.musicStatus));
  observe(25,"delayed");assert.ok(visible(snapshot.musicStatus));
  observe(31,"delayed");assert.ok(!visible(snapshot.musicStatus));
  observe(32,"ok");assert.ok(visible(snapshot.musicStatus));
  snapshot.musicStatus=musicChoice(snapshot.musicStatus,"hide",new Date());
  observe(33,"ok");assert.ok(!visible(snapshot.musicStatus));
  assert.ok(!visible(musicChoice(snapshot.musicStatus,"auto-off",new Date())));
});

test("a diary log leaving RSS keeps its rating and count, edits replace the same log",async()=>{
  const entry=(slug,date,rating)=>`<item><title>Same</title><link>https://letterboxd.com/hnitch/film/same/${slug}</link><letterboxd:rewatch>${slug?"Yes":"No"}</letterboxd:rewatch><letterboxd:watchedDate>${date}</letterboxd:watchedDate><letterboxd:memberRating>${rating}</letterboxd:memberRating></item>`;
  const read=async(previous,logs)=>(await readLetterboxd(previous,{},async url=>url.endsWith("/rss/")?`<rss><channel>${logs}</channel></rss>`:"")).data;
  const first=await read(null,entry("","2026-11-04",4));
  const second=await read(first,entry("1/","2026-11-05",4.5));
  const third=await read(second,entry("1/","2026-11-05",3));
  assert.deepEqual(third.recent[0].rewatchStats,{logged:2,partial:false,daysApart:1,previousRating:4});
  assert.equal(third.history.length,2);
  const svg=renderFilmTile(third.recent[0],null,0);
  assert.match(svg,/4 → 3/);
  assert.match(svg,/watched Nov 2026/);
  assert.match(svg,/>no written review</);
  assert.doesNotMatch(svg,/“/);
});

test("Instagram accepts only the exact account and a square profile JPEG", async () => {
  const {verifiedAvatar,readInstagramAvatarFromPage}=await import("./instagram-source.mjs");
  const html=name=>'<meta content="hn (&#064;'+name+')" property="og:title"><meta content="https://scontent.cdninstagram.com/p.jpg" property="og:image">';
  assert.equal(instagramOgAvatarUrl(html("hnitch_2")),null);
  assert.equal(instagramOgAvatarUrl(html("hnitch.other")),null);
  assert.ok(instagramOgAvatarUrl(html("hnitch")));
  assert.equal(instagramOgAvatarUrl(html("hnitch").replace(".com/",".com.example.org/")),null);
  await assert.rejects(readInstagramAvatarFromPage(async()=>new Response('',{status:429})),/429/);
  const bytes=Buffer.alloc(2000);
  bytes.write('ffd8ffc000110800960096','hex');
  bytes.writeUInt16BE(0xffd9,1998);
  const result=await readInstagramAvatarFromPage(async url=>url.includes("cdninstagram")?
    new Response(bytes,{headers:{"content-type":"image/jpeg"}}):new Response(html("hnitch")));
  assert.equal(result.data.username,"hnitch");
  bytes.writeUInt16BE(48,9);
  assert.throws(()=>verifiedAvatar(bytes),/square/);
});

test("a delayed Instagram sync cannot replace a newer photo or an uploaded override", async()=>{
  const {acceptInstagramCheck}=await import("./update-profile.js");
  const bytes=Buffer.alloc(2000);
  bytes.write('ffd8ffc000110800960096','hex');
  bytes.writeUInt16BE(0xffd9,1998);
  const now=new Date("2026-12-12T22:00:00Z");
  const saved={avatarHash:"old",lastAttemptAt:"2026-12-11T22:00:00Z"};
  const sync={before:"old",manual:false,avatar:"data:image/jpeg;base64,"+bytes.toString("base64"),checkedAt:now.toISOString()};
  const result=acceptInstagramCheck(saved,sync,now);
  assert.equal(result.data.lastSuccessAt,sync.checkedAt);
  assert.ok(!result.data.manual);
  assert.throws(()=>acceptInstagramCheck({...saved,manual:true},sync,now));
  assert.throws(()=>acceptInstagramCheck(result.data,sync,now));
  assert.throws(()=>acceptInstagramCheck(saved,sync,new Date(+now+3600000)));
});

test("an empty shelf has its own illustration and never retains a previous cover", async () => {
  const {compactCard} = await import("./mobile-cards.js");
  const previousArt = "data:image/jpeg;base64,OLD";
  const desktop = renderBookCurrent(null, previousArt);
  const mobile = compactCard("goodreads-current", null, previousArt, 0, {});
  for (const svg of [desktop, mobile]) {
    const {svg:root} = await parseStringPromise(svg);
    assert.ok(root.$["aria-label"].startsWith("between books... "));
    assert.match(svg, /fill="#fffaf5">between books\.\.\.<\/text>/);
    assert.doesNotMatch(svg, /<image|SHELF STATUS|empty-shelf-icon/);
  }
  assert.match(desktop, /viewBox="0 0 860 166"/);
  assert.match(mobile, /viewBox="0 0 344 124"/);
  const current = renderBookCurrent({title:"Next book",author:"Example"}, previousArt);
  assert.match(current, /Currently reading Next book/);
  assert.doesNotMatch(current, /between books/);
});

test("empty shelf rotates approved captions once per Malaysian day in both layouts", async () => {
  const {renderBetweenBooks,shelfCopy} = await import("./between-books.js");
  const {compactCard} = await import("./mobile-cards.js");
  const start = Date.parse("2026-12-14T00:00:00+08:00");
  const captions = ["probably staring at my bookshelf.", "next obsession pending.",
    "currently accepting recommendations.", "still deciding what to read next.",
    "do i start another series or behave?", "another fantasy trilogy? surely not.",
    "tempted to make this a bookstore problem.", "looking for something to lose sleep over.",
    "the next five-star read is in here somewhere.", "accepting applications for my next obsession.",
    "one standalone wouldn’t hurt.", "choosing a book is a whole separate hobby.",
    "nothing to read. apparently.", "perhaps buying another one will help.",
    "the reading slump allegations are false."];
  for (let day=0; day<=captions.length; day++) {
    const midnight = start + day * 86400000;
    const copy = shelfCopy(new Date(midnight));
    assert.deepEqual(shelfCopy(new Date(midnight + 86399999)),copy);
    assert.equal(copy.alt, "between books... " + captions[day % captions.length]);
    const desktop = renderBetweenBooks(false,copy);
    const mobile = compactCard("goodreads-current",null,null,0,{copy});
    for (const svg of [desktop,mobile]) {
      const {svg:root}=await parseStringPromise(svg);
      assert.equal(root.$["aria-label"],copy.alt);
      assert.match(svg,/fill="#fffaf5">between books\.\.\.<\/text>/);
    }
    assert.ok(desktop.includes(">"+copy.aside+"</text>"));
    for (const line of copy.lines) assert.ok(mobile.includes(">"+line+"</tspan>"));
  }
});

import {nextShelfState, shelfCopy as gapCaption, renderBetweenBooks as gapCard} from "./between-books.js";
import {finishedShelf as orderFinishes} from "./finished-books.js";
const gapStart = Date.parse("2026-12-14T22:00:00+08:00");
const gapTime = hours => new Date(gapStart + hours*3600000);
const older = {bookId:"old", readAt:"2026-12-10", rating:5};
const latest = {bookId:"last", readAt:"2026-12-14", rating:3,averageRating:4.23};
function finish(book, lastState, time=gapTime(0)) {
  const before={current:book, recent:[older]};
  const shelf=orderFinishes([{...older, review:"edited today"},book],before);
  const gap=nextShelfState({goodreads:before,betweenBooks:lastState},shelf,time);
  return {goodreads:shelf,betweenBooks:gap};
}

test("all approved reactions rotate by the newest finish's personal rating in both layouts",async()=>{
  const expected=[
    [[3.75,4,4.5,5],["still mentally in the last one.", "i miss them already.",
      "considering making this my entire personality.", "the book hangover is very real."]],
    [[3,3.25,3.5],["liked it enough. moving on.", "i have some thoughts. none particularly strong.",
      "well that happened.", "did i like it ? depends when you ask.", "respectfully underwhelmed."]],
    [[0.5,1,2,2.75],["i would like those hours back.", "the bar is on the floor.",
      "i owe my other unread books an apology.", "whoever recommended that owes me an explanation.",
      "desperately seeking a redemption read.", "well at least it’s over.",
      "suddenly very selective about my next read."]],
  ];
  for(const [ratings,lines] of expected) {
    let state;
    for(let i=0; i<=lines.length; i++) {
      const {goodreads,betweenBooks}=finish({...latest,bookId:String(i),rating:ratings[i%ratings.length]},state);
      const copy=gapCaption(gapTime(0),goodreads.recent,betweenBooks);
      assert.equal(copy.aside,lines[i%lines.length]);
      assert.deepEqual(nextShelfState({goodreads,betweenBooks},goodreads,gapTime(1)),betweenBooks);
      for(const mobile of [true,false]){
        const svg=gapCard(mobile,copy);
        const {svg:root}=await parseStringPromise(svg);
        assert.equal(root.$["aria-label"],"between books... "+copy.aside);
        for(const line of copy.lines)assert.ok(svg.includes(line));
      }
      state=nextShelfState({goodreads,betweenBooks},{current:{bookId:"next"},recent:goodreads.recent},gapTime(2));
      assert.ok(!state.startedAt);
    }
  }
});

test("a six-hour reaction survives midnight and edits, followed by general captions at hours 6, 24 and 48",()=>{
  const snapshot=finish(latest);
  const {goodreads,betweenBooks}=snapshot;
  const at=h=>gapCaption(gapTime(h),goodreads.recent,betweenBooks).aside;
  assert.equal(at(0),"liked it enough. moving on.");
  assert.equal(at(5.999),at(0));
  assert.equal(at(6),"probably staring at my bookshelf.");
  assert.equal(at(23.999),at(6));
  assert.equal(at(24),"next obsession pending.");
  assert.equal(at(48),"currently accepting recommendations.");
  const edited={recent:[{...latest,review:"new review",rating:2},older]};
  const corrected=nextShelfState(snapshot,edited,gapTime(2));
  assert.equal(corrected.startedAt,betweenBooks.startedAt);
  assert.equal(gapCaption(gapTime(2),edited.recent,corrected).aside,"i would like those hours back.");
  assert.equal(gapCaption(gapTime(6),edited.recent,corrected).aside,at(6));
  const expired=nextShelfState(snapshot,edited,gapTime(9));
  assert.equal(expired.mood,null);
  assert.equal(expired.startedAt,betweenBooks.startedAt);
  assert.equal(dataChanged(snapshot,{...snapshot,betweenBooks:expired}),false);
});

test("unrated books and removals cannot borrow an old reaction or start a fresh rating window",()=>{
  for (const rating of [{rating:null,displayRating:4.5},{rating:0},{rating:5,ratingSource:"unavailable"},{rating:6}]){
    const snapshot=finish({...latest,...rating});
    const {goodreads,betweenBooks}=snapshot;
    assert.equal(gapCaption(gapTime(1),goodreads.recent,betweenBooks).aside,"probably staring at my bookshelf.");
    const rated=nextShelfState(snapshot,{recent:[latest,older]},gapTime(4));
    assert.equal(rated.mood,"fine");
    assert.equal(rated.startedAt,betweenBooks.startedAt);
    assert.equal(nextShelfState(snapshot,{recent:[latest,older]},gapTime(7)).mood,null);
  }
  const removed=nextShelfState({goodreads:{current:latest,recent:[older]}},{recent:[older]},gapTime(0));
  assert.equal(removed.mood,null);
  const direct=nextShelfState({goodreads:{recent:[older]}},{recent:[latest,older]},gapTime(1));
  assert.equal(direct.mood,"fine");
});

const fallbackPrevious = {
  current:{bookId:"42",title:"Last finish",readingSessionId:"recent",progress:{page:9},review:"",rating:0},
  recent:[
    {bookId:"41",title:"Old finish",readAt:"2026-12-13",review:"rtc...",rating:3},
    {bookId:"40",title:"Cached",readAt:"2026-12-12",review:"These tags stay.",rating:4},
  ]
};
const activityRow=(id,date,body,rating=5)=>`<tr class="update" data-timestamp="${date}">
  <td><div class="updateAction"><strong><a href="/user/show/178629903-haarshaan">haarshaan</a></strong>
  rated a book ${[1,2,3,4,5].map(n=>`<span class="staticStar p${n<=rating?10:0}"></span>`).join("")}</div>
  <a class="bookTitle" href="/book/show/${id}-title">Book</a></td></tr>
  ${body?`<tr class="update no_border"><td id="reviewTextContainer9${id}">${body}</td></tr>`:""}
  <tr class="feedFooterReview" id="update_comment_stuff_Review9${id}"><td></td></tr>`;
const activityTable=rows=>`<table class="newsfeedUpdates">${rows}</table>`;
const activityText=(id,review)=>`<span id="freeTextreview9${id}">${review}</span>`;
const previousSuccess="2026-12-14T17:10:36.000Z";

test("manual and automatic refresh recover confirmed finishes and edits independently of the profile", async()=>{
  const {readGoodreadsBooks}=await import("./update-profile.js");
  const {bookNoteKey}=await import("./book-notes.js");
  for(const manual of [undefined,"123"]){
    const coverage={lastSuccessAt:previousSuccess}, observed=new Set();
    const feed=await readGoodreadsBooks(fallbackPrevious,async()=>{throw Error("edition down");},observed,coverage,manual,async(url,options)=>{
      if(url.includes("delayable_user_show")){
        assert.equal(options.bypassCache,!!manual);
        return activityTable(activityRow("41","2026-12-16T15:14:00Z",activityText("41","edited review"),3)
          +activityRow("42","2026-12-16T15:01:00Z",activityText("42","new<br>review"))
          +activityRow("41","2026-12-13",activityText("41","rtc..."))
          +activityRow("77","2026-11-07",activityText("77","unavailable book")));
      }
      if(url.includes("/user/show/") && !manual)return "";
      throw Error("HTTP 404");
    });
    assert.equal(coverage.partial,true);
    assert.equal(coverage.shelfVerified,false);
    assert.equal(feed.current,null);
    const [completed,edited,saved]=feed.recent;
    assert.equal(completed.bookId,"42");
    assert.equal(completed.readAt,"2026-12-16T15:01:00Z");
    assert.equal(completed.rating,5);
    assert.equal(completed.progress,undefined);
    assert.equal(completed.review,"new review");
    assert.equal(edited.readAt,"2026-12-13");
    assert.equal(edited.review,"edited review");
    assert.deepEqual(observed,new Set([bookNoteKey(edited),bookNoteKey(completed)]));
    assert.deepEqual(saved,fallbackPrevious.recent[1]);
    assert.equal(fallbackPrevious.current.progress.page,9);
  }
});

test("foreign, unconfirmed and stale activity cannot finish a cached read or re-use stale text",async()=>{
 const {parsePublicGoodreads}=await import("./goodreads-fallback.js");
 const finished=activityRow("42","2026-12-16",activityText("42","review"));
 for(const row of [finished.replace("178629903","1786299039"),finished.replace("2026-12-16","2026-12-10"),
  finished.replace("2026-12-16","invalid"),finished.replace("rated a book","started reading"),
  finished.replaceAll('p10','p0'),finished.replace('reviewTextContainer','unmatched').replace('update_comment_stuff_Review','unmatched')]){
   const observed=new Set();
   const shelf=parsePublicGoodreads("",activityTable(row+activityRow("40","2026-12-16",'<span data-text-id="1">truncated</span>',2)),
     fallbackPrevious,[],observed,{lastSuccessAt:previousSuccess});
   assert.equal(shelf.current.bookId,"42");
   assert.equal(shelf.recent[1].rating,2);
   assert.equal(shelf.recent[1].review,"These tags stay.");
   assert.equal(observed.size,0);
 }
 assert.throws(()=>parsePublicGoodreads("","",fallbackPrevious));
});

test("partial checks advance the attempt clock and keep the full shelf success time",()=>{
 const now=new Date("2026-12-16T15:38:48Z");
 const checks=recordFeedChecks({sources:{goodreads:{lastSuccessAt:previousSuccess}}},{goodreads:{checkStatus:"partial"}},now);
 assert.equal(checks.sources.goodreads.checkedAt,now.toISOString());
 assert.equal(checks.sources.goodreads.lastSuccessAt,previousSuccess);
 assert.match(freshnessMarkup(previousSuccess,checks,now),/Goodreads partially synced/);
});

const readingEvent=(id,date,verb='started reading')=>`<tr class="update" data-timestamp="${date}"><td>
 <div class="updateAction"><a href="/user/show/178629903-haarshaan">haarshaan</a> ${verb}</div>
 <a href="/book/show/${id}-new"><img src="https://i.gr-assets.com/images/S/book.jpg"></a>
 <a class="bookTitle" href="/book/show/${id}-new">New book</a>
 <a class="authorName">Some Author</a></td></tr>`;

test('manual and scheduled checks recover a dated start without a shelf or new review',async()=>{
 const {readGoodreadsBooks}=await import('./update-profile.js');
 const {progressForCurrentBook}=await import('./reading-progress.js');
 for(const manual of [undefined,'501']){
  const observed=new Set(), coverage={lastSuccessAt:previousSuccess};
  const loadActivity=async(url,options)=>{
   if(!url.includes('delayable_user_show'))throw Error('shelf offline');
   assert.equal(options.bypassCache,Boolean(manual));
   return activityTable(readingEvent('43','December 16, 2026 08:45'));
  };
  const previous={...fallbackPrevious,current:null};
  const shelf=await readGoodreadsBooks(previous,async id=>({bookId:id,title:'Edition',author:'Some Author',pages:410}),
    observed,coverage,manual,loadActivity);
  assert.equal(shelf.current.bookId,'43');
  assert.equal(shelf.current.title,'Edition');
  assert.equal(shelf.current.pages,410);
  assert.ok(shelf.current.readingSessionId);
  assert.deepEqual(shelf.recent,previous.recent);
  assert.equal(observed.size,0);
  assert.equal(coverage.shelfVerified,false);
  assert.equal(coverage.currentFromActivity,true);
  assert.equal(coverage.partial,true);
  const saved={bookId:'43',readingSessionId:shelf.current.readingSessionId,updatedAt:'2026-12-16T18:00:00Z',
    progress:{page:40,total:410,percent:10,source:'shortcut'}};
  const replay=await readGoodreadsBooks(shelf,()=>assert.fail('cached edition'),observed,
    {lastActivityAt:coverage.lastActivityAt,lastSuccessAt:previousSuccess},manual,loadActivity);
  assert.deepEqual(replay,shelf);
  assert.deepEqual(progressForCurrentBook(saved,replay.current),saved.progress);
 }
});

test('activity respects newer finishes, DNF, shelf snapshots, ownership and ambiguous starts',async()=>{
 const {parsePublicGoodreads}=await import('./goodreads-fallback.js');
 const start=readingEvent('43','December 16, 2026 08:45');
 const prior={current:null,recent:fallbackPrevious.recent};
 const old=activityRow('41','2026-12-16T18:00:00Z',activityText('41','an edited review'));
 const read=(rows,profile='')=>parsePublicGoodreads(profile,activityTable(old+rows),prior,[],new Set(),{lastSuccessAt:previousSuccess});
 for(const rows of [
  start.replace('178629903','1786299039'),start.replace('December 16, 2026 08:45','invalid'),
  readingEvent('43','December 14, 2026 09:10'),readingEvent('43','2099-01-01'),
  start+readingEvent('44','December 16, 2026 08:45'),
  start+activityRow('43','December 16, 2026 09:00',''),
  start+readingEvent('43','December 16, 2026 08:45','did not finish'),
  readingEvent('43','November 29, 2026 18:48')+readingEvent('43','December 07, 2026 20:39','did not finish'),
  readingEvent('44','December 16, 2026 08:40')+start+readingEvent('43','December 16, 2026 09:03','did not finish')
 ])assert.equal(read(rows).current,null);
 assert.equal(read(readingEvent('43','December 14, 2026 09:11')).current.bookId,'43');
 assert.equal(read(start).current.bookId,'43'); // A later edit to an older review does not end this session.
 assert.equal(read(start,'<div id="shelves"><a href="?shelf=currently-reading">currently-reading (0)</a></div>').current,null);
 assert.equal(read(start,'<div id="shelves"><a href="?shelf=currently-reading">currently-reading (1)</a></div><div id="currentlyReadingReviews"><a href="/book/show/40-book">Cached</a></div>').current.bookId,'40');
});

test('an inferred current book can finish, stop, or restart without reusing old progress or tags',async()=>{
 const {publicGoodreads,parsePublicGoodreads}=await import('./goodreads-fallback.js');
 const start=readingEvent('43','2026-12-15T20:00:00Z');
 const first=await publicGoodreads('',activityTable(start),{current:null,recent:fallbackPrevious.recent},
   async()=>{throw Error('edition unavailable')},new Set(),{lastSuccessAt:previousSuccess});
 assert.equal(first.current.author,'Some Author');
 assert.equal(first.current.cover,'https://i.gr-assets.com/images/S/book.jpg');
 first.current.progress={page:30};
 const parse=(previous,rows,coverage={})=>parsePublicGoodreads('',activityTable(rows),previous,[],new Set(),coverage);
 const stop={};
 const stopped=parse(first,readingEvent('43','2026-12-15T21:00:00Z','did not finish'),stop);
 assert.equal(stopped.current,null);
 assert.deepEqual(stopped.recent,first.recent);
 const edit=activityRow('41','2026-12-16',activityText('41','edited'));
 assert.equal(parse(stopped,start+edit,{lastActivityAt:stop.lastActivityAt}).current,null);
 const rating=activityRow('43','2026-12-15T21:30:00Z',activityText('43','really enjoyed it'));
 const finished=parse(first,start+rating);
 assert.equal(finished.current,null);
 assert.equal(finished.recent[0].bookId,'43');
 assert.equal(finished.recent[0].progress,undefined);
 assert.equal(parse(finished,start+edit).current,null);
 const reread=parse(finished,rating+readingEvent('43','2026-12-16T09:00:00Z'));
 assert.notEqual(reread.current.readingSessionId,first.current.readingSessionId);
 assert.equal(reread.current.review,'');
 assert.equal(reread.current.rating,0);
 assert.equal(reread.recent.some(b=>b.bookId==='43'),false);
 const switched=parse(first,start+rating+readingEvent('50','2026-12-15T22:00:00Z'));
 assert.equal(switched.current.bookId,'50');
 assert.equal(switched.recent[0].bookId,'43');
});

const emptyPublicShelf='<div id="shelves"><a href="/review/list/178629903?shelf=currently-reading">currently-reading‎ (0)</a></div>';
const ratedDirectly=activityRow("55","December 19, 2026 23:37",
 '<span id="freeTextContainerreview955">short but complete review</span>',3);
const directEdition={bookId:'55',title:'A new book',author:'Author',readAt:'',rating:0,review:''};

test('manual and scheduled sync recover a direct-to-read review even during a profile outage',async()=>{
 const {readGoodreadsBooks}=await import('./update-profile.js');
 const {bookNoteKey}=await import('./book-notes.js');
 for(const manual of [undefined,'501'])for(const rendered of [true,false]){
  const previous={...fallbackPrevious,current:null};
  const coverage={lastSuccessAt:previousSuccess},observed=new Set();
  const updates=activityTable(ratedDirectly+
   activityRow('40','December 20, 2026 00:10',activityText('40','new text on an old review'))+
   activityRow('41','December 13, 2026 21:00',activityText('41','old review')));
  const result=await readGoodreadsBooks(previous,async id=>{assert.equal(id,'55');return directEdition},observed,coverage,manual,async url=>{
   if(url.includes('delayable_user_show'))return updates;
   if(url.includes('/user/show/'))return '';
   throw Error('404');
  },async()=>{if(rendered)return emptyPublicShelf;throw Error('browser unavailable')});
  assert.equal(coverage.partial,!rendered);
  assert.equal(coverage.shelfVerified,rendered);
  assert.equal(coverage.shelfSource,rendered?'rendered-profile':undefined);
  assert.equal(result.current,null);
  assert.deepEqual(result.recent.map(x=>x.bookId),['55','41','40']);
  assert.equal(result.recent[0].readAt,'December 19, 2026 23:37');
  assert.equal(result.recent[0].readAtSource,'first-rating');
  assert.equal(result.recent[0].review,'short but complete review');
  assert.equal(result.recent[0].rating,3);
  assert.equal(result.recent[2].readAt,'2026-12-12');
  assert.ok(result.recent.every(book=>observed.has(bookNoteKey(book))));
 }
});

test('old, mismatched, abandoned and unowned ratings do not fabricate new finishes',async()=>{
 const {parsePublicGoodreads}=await import('./goodreads-fallback.js');
 const previous={...fallbackPrevious,current:null};
 const old=activityRow('40','2026-12-16',activityText('40','verified older review'));
 for(const bad of [
   ratedDirectly.replace('178629903','887766'),
   ratedDirectly.replace('December 19, 2026 23:37','December 10, 2026 10:00'),
   ratedDirectly.replace('stuff_Review955','stuff_Review854'),
   ratedDirectly.replace('freeTextContainerreview955','freeTextContainerreview765'),
   ratedDirectly+readingEvent('55','December 20, 2026 00:00','did not finish'),
   ratedDirectly.replaceAll('p10','p0')
 ]){
  const result=parsePublicGoodreads('',activityTable(bad+old),previous,[directEdition],new Set(),{lastSuccessAt:previousSuccess});
  assert.ok(!result.recent.some(b=>b.bookId==='55'));
 }
 const earlier={...previous,earlier:[{bookId:'55',title:'An old read',readAt:'2026-10-01'}]};
 const result=parsePublicGoodreads('',activityTable(ratedDirectly),earlier,[directEdition],new Set(),{lastSuccessAt:previousSuccess});
 assert.equal(result.recent.at(-1).readAt,'2026-10-01');
 const edited=activityRow('55','December 20, 2026 00:00',activityText('55','an update'));
 const duplicates=parsePublicGoodreads('',activityTable(edited+ratedDirectly),previous,[directEdition]);
 assert.equal(duplicates.recent[0].review,'an update');
 assert.equal(duplicates.recent[0].readAt,'December 19, 2026 23:37');
});

test('signed-out profile rendering validates the shelf owner, checks redirects and always closes',async()=>{
 const {renderedProfile,profileUrl}=await import('./goodreads-profile.js');
 for(const [url,html,success] of [[profileUrl,emptyPublicShelf,true],[profileUrl,emptyPublicShelf.replace('178629903','999'),false],
    ['https://www.goodreads.com/user/sign_in',emptyPublicShelf,false],[profileUrl,'<p>Unable to load</p>',false]]){
  let closed=false;
  const page={goto:async to=>assert.equal(to,profileUrl),waitForFunction:async()=>{},url:()=>url,content:async()=>html};
  const result=await renderedProfile({launch:async opts=>{
   assert.equal(opts.env.GITHUB_TOKEN,undefined);
   assert.equal(opts.userDataDir,undefined);
   return {newPage:async()=>page,close:async()=>{closed=true}};
  }});
  assert.equal(Boolean(result),success);
  assert.equal(closed,true);
 }
});

test('a late public update can recover from the rendered profile after the activity request fails',async()=>{
 const {readGoodreadsBooks}=await import('./update-profile.js');
 const coverage={lastSuccessAt:'2026-12-20T10:00:00Z'};
 const prior={current:null,recent:[fallbackPrevious.recent[0]]};
 const result=await readGoodreadsBooks(prior,async()=>directEdition,new Set(),coverage,undefined,
   async()=>{throw Error('offline')},async({needActivity})=>{
    assert.equal(needActivity,true);
    return emptyPublicShelf+activityTable(ratedDirectly+activityRow('41','2026-12-13',activityText('41','old title')));
   });
 assert.equal(result.recent[0].bookId,'55');
 assert.equal(coverage.partial,false);
});

function gridSample(shelf, ids) {
 const cards=ids.map(id=>`<div class="gr_grid_book_container"><a href="https://www.goodreads.com/review/show/9${id}?utm_source=grid_widget"><img alt="reader's pick" src="https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/books/1000l/${id}._SY75_.jpg"></a></div>`).join('');
 const grid=`<h2><a href="https://www.goodreads.com/review/list/178629903-haarshaan?shelf=${shelf}&amp;utm_source=grid_widget">Books</a></h2>
  <div class="gr_grid_container">${cards}<br><a class="gr_grid_branding" href="/user/show/178629903-haarshaan">haarshaan's books</a></div>`;
 const encoded=JSON.stringify(grid).slice(1,-1).replaceAll("'","\\'").replaceAll('</','<\\/');
 return `  var widget_code = '${encoded}'\n  var widget_div = document.getElementById('gr_grid_widget_')`;
}

test('only complete, correctly identified Goodreads widgets can confirm an empty or occupied shelf',async()=>{
 const {parseGrid}=await import('./goodreads-widget.js');
 const reading=gridSample('currently-reading',['55']);
 const empty=gridSample('currently-reading',[]);
 assert.deepEqual(parseGrid(empty,'currently-reading'),[]);
 assert.deepEqual(parseGrid(reading,'currently-reading'),[{bookId:'55',reviewId:'955'}]);
 for(const invalid of ['', '<title>Sign in</title>', empty.replace('178629903','1786299039'),
  empty.replace('/user/show/178629903','/user/show/111'),reading.replace('i.gr-assets.com','other.invalid'),
  reading.replace('gr_grid_book_container','unknown'),empty.replace('gr_grid_branding','broken'),
  gridSample('read',[]),gridSample('currently-reading',['55','55']),empty.split('\n')[0]]){
  assert.equal(parseGrid(invalid,'currently-reading'),undefined);
 }
});

test('verified widgets supply the currently reading card, date-read order and exact review coverage for both triggers',async()=>{
 const {readGoodreadsBooks}=await import('./update-profile.js');
 const {bookNoteKey}=await import('./book-notes.js');
 const {finishedShelf}=await import('./finished-books.js');
 for(const manual of [undefined,'42']){
  const previous={...fallbackPrevious,current:null};
  const coverage={lastSuccessAt:previousSuccess}, observed=new Set(),requests=[];
  const fetchFeed=async(url,options)=>{
   requests.push(url);
   assert.equal(options.bypassCache,!!manual);
   if(url.includes('delayable_user_show'))return activityTable(ratedDirectly+
    activityRow('41','2026-12-13',activityText('41','a longer text'))+
    activityRow('40','2026-12-12',activityText('40','another review')));
   const params=new URL(url).searchParams;
   assert.equal(params.get('order'),'d');
   if(params.get('shelf')==='read'){
    assert.equal(params.get('sort'),'date_read');
    return gridSample('read',['41','55','40']);
   }
   return gridSample('currently-reading',['77']);
  };
  const edition=async id=>id==='77'?{bookId:id,title:'Now reading',author:'Someone'}:directEdition;
  const shelf=await readGoodreadsBooks(previous,edition,observed,coverage,manual,fetchFeed,async()=>assert.fail('unexpected browser'));
  assert.equal(requests.length,3);
  assert.equal(coverage.shelfSource,'shelf-widget');
  assert.equal(coverage.partial,false);
  assert.equal(shelf.current.title,'Now reading');
  assert.ok(shelf.current.readingSessionId);
  assert.deepEqual(shelf.recent.map(b=>b.bookId),['41','55','40']);
  assert.deepEqual(finishedShelf(shelf.recent,shelf,shelf.current.bookId,shelf.readOrder).recent,shelf.recent);
  assert.deepEqual([...observed].sort(),shelf.recent.map(bookNoteKey).sort());
  const updated=await readGoodreadsBooks({...shelf,current:{...shelf.current,progress:{page:40}}},edition,
    new Set(),{},manual,fetchFeed);
  assert.equal(updated.current.readingSessionId,shelf.current.readingSessionId);
  assert.equal(updated.current.progress.page,40);
 }
});

test('an empty grid confirms between books while a mismatched review never enters AI verification',async()=>{
 const {readGoodreadsBooks}=await import('./update-profile.js');
 const coverage={},observed=new Set();
 const shelf=await readGoodreadsBooks(fallbackPrevious,async()=>directEdition,observed,coverage,undefined,async url=>{
  if(url.includes('delayable_user_show'))return activityTable(ratedDirectly);
  if(url.includes('shelf=read'))return gridSample('read',['55','41','40']).replace('review/show/955','review/show/123');
  return gridSample('currently-reading',[]);
 });
 assert.equal(shelf.current,null);
 assert.deepEqual(shelf.recent,fallbackPrevious.recent);
 assert.equal(observed.size,0);
 assert.equal(coverage.shelfVerified,true);
 assert.equal(coverage.partial,true);
});
