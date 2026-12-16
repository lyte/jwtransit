import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { languageByCode } from "./languages.js";
import { formatLength } from "./time.js";

const USER_AGENT = "JWTransit/1.0 (+https://github.com/lyte/jwtransit)";
const WEEK = 7 * 24 * 60 * 60 * 1000;

export class SongError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export function coverUrl(track) {
  const number = String(track).padStart(3, "0");
  return `https://cms-imgp.jw-cdn.org/img/p/sjjm/univ/art/sjjm_univ_sqr_${number}_lg.jpg`;
}

export function parseCatalog(payload) {
  const media = payload?.category?.media;
  if (!Array.isArray(media)) {
    throw new SongError("The song list from jw.org was not in the expected shape.");
  }
  const songs = [];
  for (const item of media) {
    const match = /pub-sjjm_(\d+)_VIDEO/.exec(item?.languageAgnosticNaturalKey || "");
    if (!match) continue;
    const track = Number(match[1]);
    const duration = Number(item.duration);
    if (!Number.isFinite(duration)) continue;
    songs.push({
      track,
      title: String(item.title || `${track}.`),
      duration,
      ticks: Math.round(duration * 1e7),
      length: formatLength(duration),
    });
  }
  songs.sort((a, b) => a.track - b.track);
  if (!songs.length) throw new SongError("The song list from jw.org was empty.");
  return songs;
}

export function createCatalog({ cacheDir, fetchImpl = globalThis.fetch }) {
  return {
    language: languageByCode,
    async list(code) {
      const songs = await loadSongs(cacheDir, code, fetchImpl);
      return songs;
    },
    async get(code, track) {
      const songs = await loadSongs(cacheDir, code, fetchImpl);
      const song = songs.find((item) => item.track === Number(track));
      if (!song) throw new SongError(`Song ${track} isn't in the songbook for this language.`, 404);
      return song;
    },
    async cover(track) {
      const number = String(track).padStart(3, "0");
      const file = join(cacheDir, "covers", `${number}.jpg`);
      try {
        return await readFile(file);
      } catch {
        /* download below */
      }
      const bytes = await fetchBytes(fetchImpl, coverUrl(track));
      if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
        throw new SongError("The song cover from jw.org was not a JPEG.");
      }
      await mkdir(join(cacheDir, "covers"), { recursive: true });
      await writeFile(file, bytes);
      return bytes;
    },
  };
}

async function loadSongs(cacheDir, code, fetchImpl) {
  const language = languageByCode(code);
  if (!language) throw new SongError("Choose a song language JWTransit knows.", 400);
  const file = join(cacheDir, `songs-${code}.json`);
  let cached = null;
  try {
    cached = JSON.parse(await readFile(file, "utf8"));
  } catch {
    cached = null;
  }
  const fresh = cached?.fetchedAt && Date.now() - cached.fetchedAt < WEEK && Array.isArray(cached.songs);
  if (fresh) return cached.songs;
  try {
    const payload = await fetchJson(fetchImpl, categoryUrl(code));
    const songs = parseCatalog(payload);
    await mkdir(cacheDir, { recursive: true });
    await writeFile(file, JSON.stringify({ fetchedAt: Date.now(), songs }));
    return songs;
  } catch (error) {
    if (cached?.songs?.length) return cached.songs;
    if (error instanceof SongError) throw error;
    throw new SongError("Couldn't reach jw.org for the song list. Check the server's internet connection and try again.");
  }
}

function categoryUrl(code) {
  return `https://b.jw-cdn.org/apis/mediator/v1/categories/${encodeURIComponent(code)}/VODSJJMeetings?detailed=0`;
}

async function fetchJson(fetchImpl, url) {
  const response = await fetchImpl(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new SongError(`jw.org returned ${response.status} for the song list.`);
  return response.json();
}

async function fetchBytes(fetchImpl, url) {
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "image/jpeg" },
      signal: AbortSignal.timeout(25000),
    });
  } catch {
    throw new SongError("Couldn't reach jw.org for the song cover. Check the server's internet connection and try again.");
  }
  if (!response.ok) throw new SongError(`jw.org returned ${response.status} for the song cover.`);
  return Buffer.from(await response.arrayBuffer());
}
