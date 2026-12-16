import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { countsLabel, readPlaylist, readZip } from "./playlist.js";

const MAX_PLAYLISTS = 12;

export class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.playlistDir = join(dataDir, "playlists");
    this.settingsPath = join(dataDir, "settings.json");
    this.sessionsPath = join(dataDir, "sessions.json");
    this.chain = Promise.resolve();
  }

  ready() {
    return mkdir(this.playlistDir, { recursive: true });
  }

  lock(fn) {
    const run = this.chain.then(fn, fn);
    this.chain = run.then(() => {}, () => {});
    return run;
  }

  async getSettings() {
    return this.lock(async () => readSettings(this.settingsPath));
  }

  async updateSettings(patch) {
    return this.lock(async () => {
      const settings = { ...(await readSettings(this.settingsPath)), ...patch };
      await writeJson(this.settingsPath, settings);
      return publicSettings(settings);
    });
  }

  async listPlaylists() {
    return this.lock(() => this.#list());
  }

  async addPlaylist(bytes) {
    return this.lock(async () => {
      const info = readPlaylist(bytes);
      const id = randomUUID();
      const dir = join(this.playlistDir, id);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "playlist.jwlplaylist"), bytes);
      await writeThumbs(dir, bytes, info);
      const now = new Date().toISOString();
      const meta = metaFrom(id, info, now, now);
      await writeJson(join(dir, "meta.json"), meta);
      await this.#prune();
      return meta;
    });
  }

  async replacePlaylist(id, bytes) {
    return this.lock(async () => {
      const current = await this.#readMeta(id);
      const info = readPlaylist(bytes);
      const dir = join(this.playlistDir, id);
      await writeFile(join(dir, "playlist.jwlplaylist"), bytes);
      await rm(join(dir, "thumbs"), { recursive: true, force: true });
      await writeThumbs(dir, bytes, info);
      const meta = metaFrom(id, info, current.createdAt, new Date().toISOString());
      await writeJson(join(dir, "meta.json"), meta);
      return meta;
    });
  }

  async getPlaylistFile(id) {
    return this.lock(async () => {
      const meta = await this.#readMeta(id);
      const bytes = await readFile(join(this.playlistDir, id, "playlist.jwlplaylist"));
      return { meta, bytes };
    });
  }

  async getThumb(id, name) {
    return this.lock(async () => {
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return null;
      await this.#readMeta(id);
      try {
        return await readFile(join(this.playlistDir, id, "thumbs", name));
      } catch {
        return null;
      }
    });
  }

  async getMedia(id, name) {
    return this.lock(async () => {
      const safe = safeThumb(name);
      if (!safe) return null;
      const meta = await this.#readMeta(id);
      const allowed = new Set();
      for (const item of meta.items || []) {
        if (item.thumbFile) allowed.add(item.thumbFile);
        if (item.imageFile) allowed.add(item.imageFile);
      }
      if (!allowed.has(safe)) return null;
      const files = readZip(await readFile(join(this.playlistDir, id, "playlist.jwlplaylist")));
      const data = files[safe];
      return data ? Buffer.from(data) : null;
    });
  }

  async deletePlaylist(id) {
    return this.lock(async () => {
      await this.#readMeta(id);
      await rm(join(this.playlistDir, id), { recursive: true, force: true });
    });
  }

  async #list() {
    let names = [];
    try {
      names = await readdir(this.playlistDir);
    } catch {
      return [];
    }
    const metas = [];
    for (const id of names) {
      try {
        metas.push(JSON.parse(await readFile(join(this.playlistDir, id, "meta.json"), "utf8")));
      } catch {
        /* skip a half-written folder */
      }
    }
    metas.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    return metas;
  }

  async #prune() {
    const metas = await this.#list();
    for (const meta of metas.slice(MAX_PLAYLISTS)) {
      await rm(join(this.playlistDir, meta.id), { recursive: true, force: true });
    }
  }

  async #readMeta(id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      const error = new Error("That playlist is not on this server.");
      error.status = 404;
      throw error;
    }
    try {
      return JSON.parse(await readFile(join(this.playlistDir, id, "meta.json"), "utf8"));
    } catch {
      const error = new Error("That playlist is not on this server.");
      error.status = 404;
      throw error;
    }
  }
}

function metaFrom(id, info, createdAt, updatedAt) {
  return {
    id,
    name: info.name,
    fileName: info.fileName,
    createdAt,
    updatedAt,
    videoCount: info.videoCount,
    imageCount: info.imageCount,
    audioCount: info.audioCount,
    counts: countsLabel(info),
    items: info.items.map((item) => ({
      id: item.id,
      label: item.label,
      kind: item.kind,
      position: item.position,
      track: item.track,
      thumbFile: safeThumb(item.thumbFile),
      imageFile: safeThumb(item.imageFile),
    })),
  };
}

async function writeThumbs(dir, bytes, info) {
  const files = readZip(bytes);
  const thumbDir = join(dir, "thumbs");
  await mkdir(thumbDir, { recursive: true });
  for (const item of info.items) {
    const name = safeThumb(item.thumbFile);
    if (!name || !files[item.thumbFile]) continue;
    await writeFile(join(thumbDir, name), files[item.thumbFile]);
  }
}

async function readSettings(file) {
  try {
    const saved = JSON.parse(await readFile(file, "utf8"));
    return {
      language: typeof saved.language === "string" ? saved.language : "E",
      pinEnabled: Boolean(saved.pinEnabled && saved.pinHash),
      pinHash: typeof saved.pinHash === "string" ? saved.pinHash : null,
      fails: Number(saved.fails) || 0,
      lockedUntil: Number(saved.lockedUntil) || 0,
    };
  } catch {
    return { language: "E", pinEnabled: false, pinHash: null, fails: 0, lockedUntil: 0 };
  }
}

export function publicSettings(settings) {
  return {
    language: settings.language,
    pinEnabled: Boolean(settings.pinEnabled),
    hasPin: Boolean(settings.pinHash),
  };
}

export function hashPin(pin) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, salt, 32).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPin(pin, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const expected = Buffer.from(parts[2], "hex");
  const actual = scryptSync(String(pin), parts[1], expected.length);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function lockoutMs(fails) {
  if (fails < 5) return 0;
  return Math.min(30_000 * 2 ** (fails - 5), 5 * 60_000);
}

function safeThumb(name) {
  if (!name) return null;
  const base = basename(name);
  if (base !== name || !/^[A-Za-z0-9._-]+$/.test(base)) return null;
  return base;
}

async function writeJson(file, data) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2));
  await rename(tmp, file);
}
