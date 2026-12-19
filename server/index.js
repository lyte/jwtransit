import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Busboy from "busboy";
import { createAuth } from "./auth.js";
import { languages, languageByCode } from "./languages.js";
import { countsLabel, createPlaylist, mimeFromBytes, MAX_PLAYLIST_BYTES, readPlaylist, writePlaylist } from "./playlist.js";
import { createCatalog } from "./songs.js";
import { withShareMeta } from "./origin.js";
import { Store } from "./store.js";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const MAX_JSON = 1_000_000;
const SESSION_SECONDS = 30 * 24 * 60 * 60;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

export function createApp({ dataDir, catalog, store, auth } = {}) {
  if (!dataDir) throw new Error("dataDir is required");
  const playlistStore = store || new Store(dataDir);
  const songCatalog = catalog || createCatalog({ cacheDir: join(dataDir, "cache") });
  const sessions = auth || createAuth(playlistStore);

  const server = createServer(async (req, res) => {
    try {
      await route(req, res, { store: playlistStore, catalog: songCatalog, auth: sessions });
    } catch (error) {
      const status = error.status || 500;
      if (status >= 500) console.error(error);
      sendJson(res, status, {
        error: status >= 500 ? "Something went wrong." : error.message,
        pinRequired: Boolean(error.pinRequired),
      });
    }
  });
  server.store = playlistStore;
  return server;
}

async function route(req, res, ctx) {
  const url = new URL(req.url || "/", "http://localhost");
  const path = decodeURIComponent(url.pathname);
  const method = req.method || "GET";
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");

  if (method === "GET" && path === "/health") {
    sendJson(res, 200, { ok: true });
    return;
  }
  if (method === "GET" && path === "/api/auth/status") {
    sendJson(res, 200, await ctx.auth.status(cookieToken(req)));
    return;
  }
  if (method === "POST" && path === "/api/auth/login") {
    const body = await readJson(req);
    const result = await ctx.auth.login(body.pin);
    if (!result.ok) {
      sendJson(res, result.status, { error: result.error, retryAfter: result.retryAfter });
      return;
    }
    if (result.token) setCookie(res, req, result.token);
    sendJson(res, 200, { ok: true, settings: result.settings });
    return;
  }
  if (method === "POST" && path === "/api/auth/logout") {
    await ctx.auth.logout(cookieToken(req));
    setCookie(res, req, "");
    sendJson(res, 200, { ok: true });
    return;
  }

  if (path.startsWith("/api/")) {
    const settings = await ctx.auth.require(cookieToken(req));
    await api(req, res, ctx, settings, method, path);
    return;
  }

  if (method !== "GET" && method !== "HEAD") {
    sendJson(res, 405, { error: "That action isn't available." });
    return;
  }
  await serveStatic(req, res, path, method);
}

async function api(req, res, ctx, settings, method, path) {
  if (method === "GET" && path === "/api/settings") {
    const language = languageByCode(settings.language);
    sendJson(res, 200, {
      language: settings.language,
      languageName: language?.name || "English",
      pinEnabled: settings.pinEnabled,
      hasPin: Boolean(settings.pinHash),
    });
    return;
  }
  if (method === "PUT" && path === "/api/settings") {
    const body = await readJson(req);
    const language = languageByCode(body.language);
    if (!language) throw bad("Choose a language from the list.");
    const saved = await ctx.store.updateSettings({ language: language.code });
    sendJson(res, 200, { ...saved, languageName: language.name });
    return;
  }
  if (method === "POST" && path === "/api/pin") {
    const body = await readJson(req);
    const result = await ctx.auth.changePin(body);
    if (result.token) setCookie(res, req, result.token);
    else setCookie(res, req, "");
    sendJson(res, 200, result.settings);
    return;
  }
  if (method === "GET" && path === "/api/languages") {
    sendJson(res, 200, { languages });
    return;
  }
  if (method === "GET" && path === "/api/songs") {
    const songs = await ctx.catalog.list(settings.language);
    const language = languageByCode(settings.language);
    sendJson(res, 200, {
      language: settings.language,
      rtl: Boolean(language?.rtl),
      songs,
    });
    return;
  }

  const cover = path.match(/^\/api\/covers\/(\d+)$/);
  if (method === "GET" && cover) {
    const bytes = await ctx.catalog.cover(Number(cover[1]));
    sendBytes(res, 200, "image/jpeg", bytes, "public, max-age=604800");
    return;
  }

  if (method === "GET" && path === "/api/playlists") {
    const playlists = await ctx.store.listPlaylists();
    sendJson(res, 200, { playlists: playlists.map(present) });
    return;
  }
  if (method === "POST" && path === "/api/playlists") {
    const upload = await readUpload(req);
    const meta = await ctx.store.addPlaylist(upload.bytes);
    sendJson(res, 201, { playlist: present(meta) });
    return;
  }
  if (method === "POST" && path === "/api/playlists/create") {
    const draft = await readCreate(req);
    let song = null;
    if (draft.track != null) {
      const track = Number(draft.track);
      if (!Number.isInteger(track) || track < 1 || track > 300) throw bad("Choose a song number.");
      const found = await ctx.catalog.get(settings.language, track);
      const language = languageByCode(settings.language);
      if (!language) throw bad("Choose a song language in Settings first.");
      song = {
        track,
        title: found.title,
        ticks: found.ticks,
        mepsLanguage: language.meps,
        coverBytes: await ctx.catalog.cover(track),
      };
    }
    const bytes = createPlaylist({ name: draft.name, images: draft.images, song });
    readPlaylist(bytes);
    const meta = await ctx.store.addPlaylist(bytes);
    sendJson(res, 201, { playlist: present(meta) });
    return;
  }

  const file = path.match(/^\/api\/playlists\/([^/]+)\/file$/);
  if (method === "GET" && file) {
    const { meta, bytes } = await ctx.store.getPlaylistFile(file[1]);
    const name = meta.fileName || "playlist.jwlplaylist";
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", contentDisposition(name));
    res.setHeader("Content-Length", bytes.length);
    res.end(bytes);
    return;
  }

  const media = path.match(/^\/api\/playlists\/([^/]+)\/media\/([^/]+)$/);
  if (method === "GET" && media) {
    const bytes = await ctx.store.getMedia(media[1], media[2]);
    if (!bytes) {
      sendJson(res, 404, { error: "That image is missing." });
      return;
    }
    sendBytes(res, 200, mimeFromBytes(bytes, "image/jpeg"), bytes, "private, max-age=3600");
    return;
  }

  const thumb = path.match(/^\/api\/playlists\/([^/]+)\/thumbs\/([^/]+)$/);
  if (method === "GET" && thumb) {
    const bytes = await ctx.store.getThumb(thumb[1], thumb[2]);
    if (!bytes) {
      sendJson(res, 404, { error: "That thumbnail is missing." });
      return;
    }
    sendBytes(res, 200, mimeFromBytes(bytes, "image/jpeg"), bytes, "private, max-age=3600");
    return;
  }

  const one = path.match(/^\/api\/playlists\/([^/]+)$/);
  if (one && method === "DELETE") {
    await ctx.store.deletePlaylist(one[1]);
    sendJson(res, 200, { ok: true });
    return;
  }
  if (one && method === "POST") {
    const { meta, bytes } = await ctx.store.getPlaylistFile(one[1]);
    const changes = await readEdit(req, settings, ctx);
    const edited = writePlaylist(bytes, changes);
    readPlaylist(edited);
    const saved = await ctx.store.replacePlaylist(meta.id, edited);
    sendJson(res, 200, { playlist: present(saved) });
    return;
  }

  sendJson(res, 404, { error: "Not found." });
}

function present(meta) {
  return {
    id: meta.id,
    name: meta.name,
    fileName: meta.fileName,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    videoCount: meta.videoCount,
    imageCount: meta.imageCount,
    audioCount: meta.audioCount,
    counts: meta.counts || countsLabel(meta),
    items: (meta.items || []).map((item) => ({
      id: item.id,
      label: item.label,
      kind: item.kind,
      position: item.position,
      track: item.track,
      thumbUrl: item.thumbFile
        ? `/api/playlists/${meta.id}/thumbs/${encodeURIComponent(item.thumbFile)}`
        : null,
      fullUrl: (item.imageFile || item.thumbFile)
        ? `/api/playlists/${meta.id}/media/${encodeURIComponent(item.imageFile || item.thumbFile)}`
        : null,
    })),
  };
}

async function serveStatic(req, res, path, method) {
  const rel = path === "/" ? "index.html" : path.replace(/^\/+/, "");
  if (!rel || rel.split("/").includes("..")) {
    sendJson(res, 404, { error: "Not found." });
    return;
  }
  const full = join(PUBLIC_DIR, rel);
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR.endsWith(sep) ? PUBLIC_DIR : PUBLIC_DIR + sep)) {
    sendJson(res, 404, { error: "Not found." });
    return;
  }
  try {
    const info = await stat(full);
    if (!info.isFile()) throw new Error("not a file");
    let body = await readFile(full);
    const type = TYPES[extname(full).toLowerCase()] || "application/octet-stream";
    if (extname(full).toLowerCase() === ".html") {
      body = Buffer.from(withShareMeta(body.toString("utf8"), req));
    }
    const cache = full.endsWith(".html") || full.endsWith("sw.js") ? "no-cache" : "public, max-age=86400";
    res.statusCode = 200;
    res.setHeader("Content-Type", type);
    res.setHeader("Cache-Control", cache);
    res.setHeader("Content-Length", body.length);
    res.end(method === "HEAD" ? undefined : body);
  } catch {
    sendJson(res, 404, { error: "Not found." });
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_JSON) {
        reject(bad("Request is too large.", 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(bad("That was not valid JSON."));
      }
    });
    req.on("error", reject);
  });
}

function readUpload(req) {
  return new Promise((resolve, reject) => {
    let busboy;
    try {
      busboy = Busboy({ headers: req.headers, limits: { files: 1, fileSize: MAX_PLAYLIST_BYTES } });
    } catch {
      reject(bad("Choose a .jwlplaylist file."));
      return;
    }
    const chunks = [];
    let tooBig = false;
    let got = false;
    busboy.on("file", (_name, file) => {
      got = true;
      file.on("data", (chunk) => chunks.push(chunk));
      file.on("limit", () => {
        tooBig = true;
      });
    });
    busboy.on("error", () => reject(bad("Choose a .jwlplaylist file.")));
    busboy.on("finish", () => {
      if (tooBig) {
        reject(bad("That playlist is larger than 80 MB.", 413));
        return;
      }
      if (!got) {
        reject(bad("Choose a .jwlplaylist file."));
        return;
      }
      resolve({ bytes: Buffer.concat(chunks) });
    });
    req.pipe(busboy);
  });
}

async function songFromTrack(trackValue, settings, ctx) {
  const track = Number(trackValue);
  if (!Number.isInteger(track) || track < 1 || track > 300) throw bad("Choose a song number.");
  const song = await ctx.catalog.get(settings.language, track);
  const language = languageByCode(settings.language);
  if (!language) throw bad("Choose a song language in Settings first.");
  return {
    track,
    title: song.title,
    ticks: song.ticks,
    mepsLanguage: language.meps,
    coverBytes: await ctx.catalog.cover(track),
  };
}

async function readEdit(req, settings, ctx) {
  const type = String(req.headers["content-type"] || "");
  if (type.includes("multipart/form-data")) {
    const draft = await readEditUpload(req);
    const changes = { items: draft.items, images: draft.images };
    if (typeof draft.name === "string") changes.name = draft.name;
    if (draft.track != null) changes.song = await songFromTrack(draft.track, settings, ctx);
    if (!changes.items.length) throw bad("Keep at least one item in the playlist.");
    return changes;
  }
  const body = await readJson(req);
  const changes = {};
  if (typeof body.name === "string") changes.name = body.name;
  if (body.track != null) changes.song = await songFromTrack(body.track, settings, ctx);
  if (!changes.name && !changes.song) throw bad("Nothing to save.");
  return changes;
}

function readEditUpload(req) {
  return new Promise((resolve, reject) => {
    let busboy;
    try {
      busboy = Busboy({
        headers: req.headers,
        limits: { files: 80, fileSize: MAX_PLAYLIST_BYTES, fields: 8, fieldSize: 20_000 },
      });
    } catch {
      reject(bad("The playlist could not be saved."));
      return;
    }
    const fields = { name: "", track: "", items: "" };
    const images = [];
    let total = 0;
    let tooBig = false;
    let failed = false;
    const fail = (error) => {
      if (failed) return;
      failed = true;
      reject(error);
    };
    busboy.on("field", (name, value) => {
      if (name === "name" || name === "track" || name === "items") fields[name] = value;
    });
    busboy.on("file", (name, file, info) => {
      if (name !== "image" && name !== "images") {
        file.resume();
        return;
      }
      const chunks = [];
      file.on("data", (chunk) => {
        total += chunk.length;
        if (total > MAX_PLAYLIST_BYTES) tooBig = true;
        chunks.push(chunk);
      });
      file.on("limit", () => {
        tooBig = true;
      });
      file.on("end", () => {
        images.push({ name: info?.filename || "image", bytes: Buffer.concat(chunks) });
      });
    });
    busboy.on("error", () => fail(bad("The playlist could not be read.")));
    busboy.on("finish", () => {
      if (failed) return;
      if (tooBig) {
        fail(bad("That playlist is larger than 80 MB.", 413));
        return;
      }
      let items;
      try {
        items = JSON.parse(fields.items || "[]");
      } catch {
        fail(bad("The playlist order could not be saved."));
        return;
      }
      if (!Array.isArray(items)) {
        fail(bad("The playlist order could not be saved."));
        return;
      }
      const track = String(fields.track || "").trim();
      resolve({
        name: fields.name,
        track: track ? track : null,
        items,
        images,
      });
    });
    req.pipe(busboy);
  });
}

function readCreate(req) {
  return new Promise((resolve, reject) => {
    let busboy;
    try {
      busboy = Busboy({
        headers: req.headers,
        limits: { files: 80, fileSize: MAX_PLAYLIST_BYTES, fields: 8, fieldSize: 200 },
      });
    } catch {
      reject(bad("Add a playlist name, then a song or images."));
      return;
    }
    const fields = { name: "", track: "" };
    const images = [];
    let total = 0;
    let tooBig = false;
    let failed = false;
    const fail = (error) => {
      if (failed) return;
      failed = true;
      reject(error);
    };
    busboy.on("field", (name, value) => {
      if (name === "name" || name === "track") fields[name] = value;
    });
    busboy.on("file", (name, file, info) => {
      if (name !== "image" && name !== "images") {
        file.resume();
        return;
      }
      const chunks = [];
      file.on("data", (chunk) => {
        total += chunk.length;
        if (total > MAX_PLAYLIST_BYTES) tooBig = true;
        chunks.push(chunk);
      });
      file.on("limit", () => {
        tooBig = true;
      });
      file.on("end", () => {
        images.push({ name: info?.filename || "image", bytes: Buffer.concat(chunks) });
      });
    });
    busboy.on("error", () => fail(bad("The playlist could not be read.")));
    busboy.on("finish", () => {
      if (failed) return;
      if (tooBig) {
        fail(bad("That playlist is larger than 80 MB.", 413));
        return;
      }
      const track = String(fields.track || "").trim();
      resolve({
        name: fields.name,
        track: track ? track : null,
        images,
      });
    });
    req.pipe(busboy);
  });
}

function cookieToken(req) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === "jwtransit") return decodeURIComponent(rest.join("="));
  }
  return "";
}

function setCookie(res, req, token) {
  const secure = isSecure(req) ? "; Secure" : "";
  const value = token
    ? `jwtransit=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`
    : `jwtransit=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`;
  res.setHeader("Set-Cookie", value);
}

function isSecure(req) {
  if (req.socket?.encrypted) return true;
  const proto = req.headers["x-forwarded-proto"];
  return typeof proto === "string" && proto.split(",")[0].trim() === "https";
}

function contentDisposition(name) {
  const ascii = name.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(payload);
}

function sendBytes(res, status, type, bytes, cache) {
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", cache);
  res.setHeader("Content-Length", bytes.length);
  res.end(bytes);
}

function bad(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function start() {
  const dataDir = process.env.DATA_DIR || join(process.cwd(), "data");
  const port = Number(process.env.PORT || 7797);
  const app = createApp({ dataDir });
  return app.store.ready().then(() => new Promise((done) => {
    app.listen(port, "0.0.0.0", () => {
      console.log(`JWTransit listening on ${port}`);
      done(app);
    });
  }));
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (entry === import.meta.url) start();
