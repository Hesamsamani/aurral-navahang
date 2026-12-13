// Aurral download source for navahang.com (Persian music archive).
// Search: the site's own JSON endpoint /main-search.php?q=...  Download: the high quality MP3 linked on the song page.
// It makes at most three small requests per search and one download per song; it never crawls the site.
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { rename, rm, stat, open } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const BASE = "https://www.navahang.com";
const HEADERS = {
  "User-Agent": "aurral-navahang-plugin/0.1 (personal use; +https://github.com/Hesamsamani/aurral-navahang)",
  "Accept-Language": "en",
};
const text = (v) => String(v ?? "").trim();
const norm = (v) =>
  text(v).toLowerCase().replace(/[\(\[][^)\]]*[\)\]]/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const tokens = (v) => new Set(norm(v).split(" ").filter((t) => t.length > 1));

function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
// Persian names are written in Latin letters in many ways (Mikham, Mikhaam), so words that differ by a letter or two count as the same.
const close = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && 1 - lev(a, b) / Math.max(a.length, b.length) >= 0.75);

// How many words of `a` are found in `b`, and how many words each side has.
function match(a, b) {
  const A = [...tokens(a)], B = [...tokens(b)];
  const used = new Set();
  let hit = 0;
  for (const t of A) {
    const j = B.findIndex((u, i) => !used.has(i) && close(t, u));
    if (j >= 0) { used.add(j); hit++; }
  }
  return { hit, a: A.length, b: B.length };
}
// Same words on both sides (used for song names).
function overlap(a, b) {
  const m = match(a, b);
  return m.a && m.b ? m.hit / Math.max(m.a, m.b) : 0;
}
// All the asked-for words are inside the other text. A credit like "Hichkas & Reza Pishro" matches "Hichkas".
function contained(a, b) {
  const m = match(a, b);
  return m.a && m.b ? m.hit / m.a : 0;
}

// Aurral's quality tiers, best first. An upgrade is only worth offering when the file the user has ranks below what this site gives.
const TIERS = ["flac-hires", "flac-standard", "mp3-320", "m4a-320", "mp3-256", "m4a-256", "mp3-192", "m4a-192", "mp3-128", "m4a-128"];
const offeredTier = (settings) => (settings?.lowQualityOnly === true ? "mp3-192" : "mp3-320");
function worthUpgrading(currentTier, settings) {
  if (!currentTier) return true;                      // Aurral does not know the current quality; it still checks every file it gets
  const have = TIERS.indexOf(currentTier);
  return have === -1 || have > TIERS.indexOf(offeredTier(settings));
}

async function api(q) {
  const r = await fetch(`${BASE}/main-search.php?q=${encodeURIComponent(q)}`, {
    headers: { ...HEADERS, Accept: "application/json", "X-Requested-With": "XMLHttpRequest" },
    signal: AbortSignal.timeout(20_000),
  }).catch(() => { throw new Error("Couldn't reach navahang.com"); });
  if (!r.ok) throw new Error(`navahang.com answered ${r.status}`);
  const body = await r.json().catch(() => ({}));
  return Array.isArray(body.MP3) ? body.MP3 : [];
}

function toResult(item, score, settings) {
  const url = text(item.url).startsWith("/") ? BASE + item.url : text(item.url);
  if (!/^https:\/\/www\.navahang\.com\/mp3\//.test(url)) return null;
  return {
    id: text(item.id) || url,
    title: text(item.song_name) || text(item.title),
    artist: text(item.artist_name) || "Unknown",
    format: "mp3",
    bitrate: settings?.lowQualityOnly === true ? 192 : 320,
    data: { url, title: text(item.song_name), artist: text(item.artist_name), score },
  };
}

async function searchSongs(track, settings) {
  const artist = text(track?.artist), title = text(track?.title);
  if (!title) return [];
  const clean = title.replace(/\s*[\(\[][^)\]]*[\)\]]/g, "").trim() || title;   // "(feat. X)", "(Remastered)"
  const queries = [...new Set([`${artist} ${clean}`.trim(), clean, artist].filter(Boolean))];
  const seen = new Map();
  for (const q of queries) {
    const items = await api(q);
    for (const it of items) {
      const tScore = Math.max(overlap(title, it.song_name), overlap(clean, it.song_name));
      // collaborations: the site credits "Hichkas & Reza Pishro", Aurral asks for "Hichkas"; an exact credit still ranks higher
      const aScore = artist ? Math.max(overlap(artist, it.artist_name), 0.9 * contained(artist, it.artist_name)) : 0.5;
      const score = 0.65 * tScore + 0.35 * aScore;
      if (tScore < 0.6) continue;                      // the song name has to match ...
      if (artist && aScore < 0.6) continue;            // ... and so does the artist, when Aurral gives one
      const prev = seen.get(it.url);
      if (!prev || prev.score < score) seen.set(it.url, { it, score });
    }
    if (seen.size >= 3) break;                          // good enough: do not keep asking the site
  }
  return [...seen.values()].sort((a, b) => b.score - a.score).slice(0, 10).map(({ it, score }) => toResult(it, score, settings)).filter(Boolean);
}

async function fromLink(link) {
  const url = text(link).replace(/^http:/, "https:");
  if (!/^https:\/\/(www\.)?navahang\.com\/mp3\/[\w-]+\/?/.test(url)) throw new Error("This is not a navahang.com song link");
  const page = await getPage(url.replace("://navahang.com", "://www.navahang.com"));
  const og = page.match(/property="og:title" content="([^"]*)"/)?.[1] ?? "";
  const m = og.replace(/&#039;|&apos;/g, "'").replace(/&amp;/g, "&").match(/^(.+?)\s+-\s+'(.+)'\s*$/);
  const artist = m ? m[1] : "Unknown", title = m ? m[2] : text(url.split("/").filter(Boolean).pop());
  return [{ id: url, title, artist, format: "mp3", bitrate: 320, data: { url: url.endsWith("/") ? url : url + "/", title, artist } }];
}

async function getPage(url) {
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw new Error("Couldn't reach navahang.com"); });
  if (!r.ok) throw new Error(`The song page answered ${r.status}`);
  return r.text();
}

function audioLinks(html) {
  const hq = html.match(/href="(https:\/\/aud\.navahang\.net\/media\/[^"]+\/hq\/[^"]+?\.mp3(?:\?download=1)?)"/)?.[1];
  const lq = html.match(/(?:content|href)="(https:\/\/aud\.navahang\.net\/media\/[^"]+\/lq\/[^"]+?\.mp3)"/)?.[1];
  return { hq: hq && hq.replace(/&amp;/g, "&"), lq: lq && lq.replace(/&amp;/g, "&") };
}

async function looksLikeMp3(file) {
  const fh = await open(file, "r");
  try {
    const b = Buffer.alloc(3);
    await fh.read(b, 0, 3, 0);
    return (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
  } finally { await fh.close(); }
}

export default {
  async test() {
    const items = await api("Hichkas");
    if (!items.length) throw new Error("navahang.com answered, but its search found nothing for a test artist");
    return { message: `navahang.com answers: found ${items.length} songs for a test search` };
  },

  downloadSource: {
    async search({ settings, track, input, upgrade }) {
      const link = text(input);
      // A link meant for another source (YouTube, SoundCloud ...) is simply not ours: answer "nothing", do not raise an error.
      if (link) return /^https?:\/\/(www\.)?navahang\.com\/mp3\//i.test(link) ? fromLink(link) : [];
      // "Quality upgrade" and "cutoff unmet" searches: only offer a file when it is better than the one the user has.
      if (upgrade && !worthUpgrading(upgrade.currentTier, settings)) return [];
      return searchSongs(track, settings);
    },

    async download({ settings, result, directory }) {
      const pageUrl = text(result?.data?.url);
      if (!/^https:\/\/www\.navahang\.com\/mp3\//.test(pageUrl)) throw new Error("This result has no navahang.com song page");
      const links = audioLinks(await getPage(pageUrl));
      const url = settings?.lowQualityOnly === true ? (links.lq ?? links.hq) : (links.hq ?? links.lq);
      if (!url) throw new Error("The song page has no download link");
      if (!/^https:\/\/aud\.navahang\.net\//.test(url)) throw new Error("Unexpected download address");
      const raw = path.join(directory, "download.mp3");
      const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(10 * 60_000) })
        .catch(() => { throw new Error("Couldn't reach the navahang.com download server"); });
      if (!r.ok || !r.body) throw new Error(`The download server answered ${r.status}`);
      await pipeline(Readable.fromWeb(r.body), createWriteStream(raw));
      if ((await stat(raw)).size < 300_000 || !(await looksLikeMp3(raw))) {
        await rm(raw, { force: true });
        throw new Error("The download was not an MP3 file");
      }
      // The site's own tags carry its name and a large cover image; keep the audio and write clean title and artist.
      const title = text(result.data.title) || text(result.title), artist = text(result.data.artist) || text(result.artist);
      const final = `${artist} - ${title}.mp3`.replace(/[\\/:*?"<>|]+/g, "_");
      const tagged = path.join(directory, "tagged.mp3");
      try {
        await run("ffmpeg", ["-y", "-v", "error", "-i", raw, "-map", "0:a", "-c", "copy", "-map_metadata", "-1",
          "-id3v2_version", "3", "-metadata", `title=${title}`, "-metadata", `artist=${artist}`, tagged], { timeout: 120_000 });
        if ((await stat(tagged)).size > 100_000) {
          await rm(raw, { force: true });
          await rename(tagged, path.join(directory, final));
          return { path: final };
        }
      } catch { await rm(tagged, { force: true }); }
      await rename(raw, path.join(directory, final));
      return { path: final };
    },
  },
};
