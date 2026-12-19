import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { unzipSync, zipSync } from "fflate";
import { unpaddedSha256 } from "./hash.js";
import { utcDbStamp, utcManifestStamp } from "./time.js";

export const MAX_PLAYLIST_BYTES = 80 * 1024 * 1024;
const MAX_BYTES = MAX_PLAYLIST_BYTES;
const IMAGE_DURATION_TICKS = 40_000_000;
const TEMPLATE_PATH = fileURLToPath(new URL("./templates/schema16.jwlplaylist", import.meta.url));

export class PlaylistError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function countsLabel({ videoCount = 0, imageCount = 0, audioCount = 0 }) {
  const parts = [];
  if (videoCount) parts.push(plural(videoCount, "video"));
  if (audioCount) parts.push(plural(audioCount, "audio"));
  if (imageCount) parts.push(plural(imageCount, "image"));
  return parts.length ? parts.join(" · ") : "Empty playlist";
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function displayName(input) {
  let name = String(input ?? "").trim().replace(/\.jwlplaylist$/i, "");
  name = name.replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").trim();
  if (!name) throw new PlaylistError("Enter a playlist name.");
  if (name.length > 80) name = name.slice(0, 80).trim();
  return name;
}

export function fileNameFor(name) {
  let base = displayName(name).replace(/\s+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
  if (!base) base = "Playlist";
  return `${base}.jwlplaylist`;
}

export function songLabel(track, title) {
  const text = String(title ?? "").trim();
  if (new RegExp(`^${track}\\.`).test(text)) return text;
  return `${track}. ${text}`;
}

export function readZip(zipBytes) {
  const bytes = toUint8(zipBytes);
  if (!bytes.length) throw new PlaylistError("This file is empty.");
  if (bytes.length > MAX_BYTES) throw new PlaylistError("That playlist is larger than 80 MB.", 413);
  let entries;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new PlaylistError("This isn't a .jwlplaylist file.");
  }
  const files = {};
  let total = 0;
  for (const [name, data] of Object.entries(entries)) {
    const key = name.replace(/^\/+/, "");
    if (!key || key.endsWith("/") || key.split("/").includes("..")) continue;
    total += data.length;
    if (total > MAX_BYTES) throw new PlaylistError("That playlist is larger than 80 MB.", 413);
    files[key] = data;
  }
  return files;
}

function findKey(files, base) {
  if (files[base]) return base;
  return Object.keys(files).find((key) => key.endsWith(`/${base}`)) || null;
}

function mustFile(files, base) {
  const key = findKey(files, base);
  if (!key) throw new PlaylistError(`This playlist is missing ${base}.`);
  return key;
}

export function readPlaylist(zipBytes) {
  const files = readZip(zipBytes);
  const manifestKey = mustFile(files, "manifest.json");
  const dbKey = mustFile(files, "userData.db");
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(files[manifestKey]));
  } catch {
    throw new PlaylistError("The playlist manifest could not be read.");
  }
  const schemaVersion = Number(manifest?.userDataBackup?.schemaVersion);
  if (schemaVersion !== 16) {
    throw new PlaylistError(
      `This playlist uses JW Library schema ${schemaVersion || "unknown"}. JWTransit supports schema 16.`,
    );
  }
  const view = withDb(files[dbKey], (db) => inspect(db)).result;
  view.manifestHash = manifest?.userDataBackup?.hash ?? "";
  view.fileName = typeof manifest?.name === "string" && manifest.name ? manifest.name : fileNameFor(view.name);
  view.schemaVersion = 16;
  return view;
}

export function writePlaylist(zipBytes, changes, now = new Date()) {
  const files = readZip(zipBytes);
  const manifestKey = mustFile(files, "manifest.json");
  const dbKey = mustFile(files, "userData.db");
  const manifest = JSON.parse(new TextDecoder().decode(files[manifestKey]));
  if (Number(manifest?.userDataBackup?.schemaVersion) !== 16) {
    throw new PlaylistError("This playlist uses a JW Library format JWTransit does not edit yet.");
  }
  const dir = dbKey.includes("/") ? dbKey.slice(0, dbKey.lastIndexOf("/") + 1) : "";
  let removeName = null;
  const edited = withDb(files[dbKey], (db) => {
    if (changes.name) {
      const name = displayName(changes.name);
      const tag = playlistTag(db);
      db.prepare("UPDATE Tag SET Name = ? WHERE TagId = ?").run(name, tag.TagId);
    }
    if (changes.song) removeName = applySong(db, changes.song);
    touch(db, now);
  });
  files[dbKey] = edited.bytes;
  if (changes.name) manifest.name = fileNameFor(changes.name);
  if (!manifest.userDataBackup) manifest.userDataBackup = {};
  manifest.userDataBackup.lastModifiedDate = utcManifestStamp(now);
  files[manifestKey] = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
  if (removeName) {
    const stale = findKey(files, removeName);
    if (stale) delete files[stale];
  }
  if (changes.song?.coverBytes) {
    const coverKey = `${dir}${changes.song.coverName}`;
    files[coverKey] = toUint8(changes.song.coverBytes);
  }
  const packed = {};
  for (const [key, value] of Object.entries(files)) packed[key] = toUint8(value);
  return Buffer.from(zipSync(packed, { level: 6 }));
}

export function sniffImage(bytes) {
  const data = toUint8(bytes);
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { mime: "image/jpeg", ext: ".jpg" };
  }
  if (
    data.length >= 8
    && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47
    && data[4] === 0x0d && data[5] === 0x0a && data[6] === 0x1a && data[7] === 0x0a
  ) {
    return { mime: "image/png", ext: ".png" };
  }
  if (
    data.length >= 12
    && data[0] === 0x52 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x46
    && data[8] === 0x57 && data[9] === 0x45 && data[10] === 0x42 && data[11] === 0x50
  ) {
    return { mime: "image/webp", ext: ".webp" };
  }
  throw new PlaylistError("Use a JPEG, PNG, or WebP image.");
}

export function mimeFromBytes(bytes, fallback = "application/octet-stream") {
  try {
    return sniffImage(bytes).mime;
  } catch {
    const data = toUint8(bytes);
    if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
      return "image/png";
    }
    return fallback;
  }
}

export function createPlaylist({ name, images = [], song = null } = {}, now = new Date()) {
  const title = displayName(name);
  const pictures = Array.isArray(images) ? images : [];
  if (!pictures.length && !song) throw new PlaylistError("Add a song or at least one image.");
  let total = 0;
  const prepared = pictures.map((image, index) => {
    const bytes = toUint8(image?.bytes);
    if (!bytes.length) throw new PlaylistError("One of the images is empty.");
    total += bytes.length;
    if (total > MAX_BYTES) throw new PlaylistError("That playlist is larger than 80 MB.", 413);
    const kind = sniffImage(bytes);
    return {
      bytes,
      mime: kind.mime,
      ext: kind.ext,
      label: imageLabel(image?.name, index),
    };
  });
  if (song?.coverBytes) {
    total += toUint8(song.coverBytes).length;
    if (total > MAX_BYTES) throw new PlaylistError("That playlist is larger than 80 MB.", 413);
  }

  const files = readZip(readFileSync(TEMPLATE_PATH));
  const manifestKey = mustFile(files, "manifest.json");
  const dbKey = mustFile(files, "userData.db");
  const thumbKey = findKey(files, "default_thumbnail.png");
  const manifest = JSON.parse(new TextDecoder().decode(files[manifestKey]));
  for (const key of Object.keys(files)) {
    if (key !== manifestKey && key !== dbKey && key !== thumbKey) delete files[key];
  }

  const edited = withDb(files[dbKey], (db) => {
    clearPlaylistRows(db);
    const tag = playlistTag(db);
    db.prepare("UPDATE Tag SET Name = ? WHERE TagId = ?").run(title, tag.TagId);
    prepared.forEach((image, index) => addImage(db, files, image, index));
    if (song) applySong(db, song);
    touch(db, now);
  });
  files[dbKey] = edited.bytes;

  const stamp = utcManifestStamp(now);
  manifest.name = fileNameFor(title);
  manifest.creationDate = stamp;
  if (!manifest.userDataBackup) manifest.userDataBackup = {};
  manifest.userDataBackup.databaseName = "userData.db";
  manifest.userDataBackup.schemaVersion = 16;
  manifest.userDataBackup.lastModifiedDate = stamp;
  manifest.userDataBackup.hash = unpaddedSha256(edited.bytes);
  files[manifestKey] = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
  if (song?.coverBytes) files[song.coverName] = toUint8(song.coverBytes);

  const packed = {};
  for (const [key, value] of Object.entries(files)) packed[key] = toUint8(value);
  const zip = Buffer.from(zipSync(packed, { level: 6 }));
  if (zip.length > MAX_BYTES) throw new PlaylistError("That playlist is larger than 80 MB.", 413);
  return zip;
}

function imageLabel(name, index) {
  const base = basename(String(name ?? "")).replace(/[\u0000-\u001f]/g, "").trim();
  return base || `Image ${index + 1}`;
}

function clearPlaylistRows(db) {
  db.exec(`
    DELETE FROM TagMap;
    DELETE FROM PlaylistItemIndependentMediaMap;
    DELETE FROM PlaylistItemLocationMap;
    DELETE FROM PlaylistItem;
    DELETE FROM IndependentMedia;
    DELETE FROM Location;
  `);
}

function addImage(db, files, image, position) {
  const tag = playlistTag(db);
  const filePath = `${randomUUID().toUpperCase()}${image.ext}`;
  const original = randomUUID().toUpperCase();
  const hash = unpaddedSha256(image.bytes);
  db.prepare(
    `INSERT INTO IndependentMedia (OriginalFilename, FilePath, MimeType, Hash) VALUES (?, ?, ?, ?)`,
  ).run(original, filePath, image.mime, hash);
  const item = db.prepare(
    `INSERT INTO PlaylistItem (Label, StartTrimOffsetTicks, EndTrimOffsetTicks, Accuracy, EndAction, ThumbnailFilePath)
     VALUES (?, NULL, NULL, 1, 2, ?)`,
  ).run(image.label, filePath);
  const itemId = rowId(item);
  const mediaId = Number(
    db.prepare("SELECT IndependentMediaId AS id FROM IndependentMedia WHERE FilePath = ?").get(filePath).id,
  );
  db.prepare(
    `INSERT INTO PlaylistItemIndependentMediaMap (PlaylistItemId, IndependentMediaId, DurationTicks)
     VALUES (?, ?, ?)`,
  ).run(itemId, mediaId, IMAGE_DURATION_TICKS);
  db.prepare(
    `INSERT INTO TagMap (PlaylistItemId, LocationId, NoteId, TagId, Position) VALUES (?, NULL, NULL, ?, ?)`,
  ).run(itemId, tag.TagId, position);
  files[filePath] = image.bytes;
}

function applySong(db, song) {
  const tag = playlistTag(db);
  const items = loadItems(db, tag.TagId);
  const existing = items.find((item) => item.locationId != null);
  const coverName = `${randomUUID().toUpperCase()}.jpeg`;
  song.coverName = coverName;
  const hash = unpaddedSha256(song.coverBytes);
  const label = songLabel(song.track, song.title);

  if (existing) {
    db.prepare(
      `UPDATE Location
       SET Track = ?, MepsLanguage = ?, KeySymbol = 'sjjm', IssueTagNumber = 0, Type = 3
       WHERE LocationId = ?`,
    ).run(song.track, song.mepsLanguage, existing.locationId);
    db.prepare(
      `UPDATE PlaylistItemLocationMap
       SET MajorMultimediaType = 2, BaseDurationTicks = ?
       WHERE PlaylistItemId = ? AND LocationId = ?`,
    ).run(song.ticks, existing.id, existing.locationId);
    const original = existing.originalFilename || randomUUID().toUpperCase();
    db.prepare(
      `INSERT INTO IndependentMedia (OriginalFilename, FilePath, MimeType, Hash) VALUES (?, ?, 'image/jpeg', ?)`,
    ).run(original, coverName, hash);
    db.prepare(
      `UPDATE PlaylistItem
       SET Label = ?, Accuracy = 1, EndAction = 1, ThumbnailFilePath = ?
       WHERE PlaylistItemId = ?`,
    ).run(label, coverName, existing.id);
    if (existing.mediaId != null) {
      db.prepare("DELETE FROM IndependentMedia WHERE IndependentMediaId = ?").run(existing.mediaId);
    }
    if (existing.thumbFile && existing.thumbFile !== coverName && !stillUsed(db, existing.thumbFile)) {
      return existing.thumbFile;
    }
    return null;
  }

  const original = randomUUID().toUpperCase();
  db.prepare(
    `INSERT INTO IndependentMedia (OriginalFilename, FilePath, MimeType, Hash) VALUES (?, ?, 'image/jpeg', ?)`,
  ).run(original, coverName, hash);
  const item = db.prepare(
    `INSERT INTO PlaylistItem (Label, StartTrimOffsetTicks, EndTrimOffsetTicks, Accuracy, EndAction, ThumbnailFilePath)
     VALUES (?, NULL, NULL, 1, 1, ?)`,
  ).run(label, coverName);
  const location = db.prepare(
    `INSERT INTO Location (
      BookNumber, ChapterNumber, DocumentId, Track, IssueTagNumber, KeySymbol, MepsLanguage, Type, Title, Specialty, Edition
    ) VALUES (NULL, NULL, NULL, ?, 0, 'sjjm', ?, 3, NULL, NULL, NULL)`,
  ).run(song.track, song.mepsLanguage);
  const itemId = rowId(item);
  const locationId = rowId(location);
  db.prepare(
    `INSERT INTO PlaylistItemLocationMap (PlaylistItemId, LocationId, MajorMultimediaType, BaseDurationTicks)
     VALUES (?, ?, 2, ?)`,
  ).run(itemId, locationId, song.ticks);
  db.prepare("UPDATE TagMap SET Position = Position + 1000 WHERE TagId = ?").run(tag.TagId);
  db.prepare("UPDATE TagMap SET Position = Position - 999 WHERE TagId = ?").run(tag.TagId);
  db.prepare(
    `INSERT INTO TagMap (PlaylistItemId, LocationId, NoteId, TagId, Position) VALUES (?, NULL, NULL, ?, 0)`,
  ).run(itemId, tag.TagId);
  return null;
}

function stillUsed(db, filePath) {
  const media = db.prepare("SELECT 1 AS ok FROM IndependentMedia WHERE FilePath = ?").get(filePath);
  if (media) return true;
  const item = db.prepare("SELECT 1 AS ok FROM PlaylistItem WHERE ThumbnailFilePath = ?").get(filePath);
  return Boolean(item);
}

function touch(db, now) {
  const stamp = utcDbStamp(now);
  const row = db.prepare("SELECT COUNT(*) AS n FROM LastModified").get();
  if (Number(row.n) > 0) db.prepare("UPDATE LastModified SET LastModified = ?").run(stamp);
  else db.prepare("INSERT INTO LastModified (LastModified) VALUES (?)").run(stamp);
}

function inspect(db) {
  const version = db.prepare("PRAGMA user_version").get();
  const tag = playlistTag(db);
  const items = loadItems(db, tag.TagId);
  const videoCount = items.filter((item) => item.kind === "video").length;
  const imageCount = items.filter((item) => item.kind === "image").length;
  const audioCount = items.filter((item) => item.kind === "audio").length;
  return {
    name: tag.Name,
    userVersion: Number(version.user_version),
    videoCount,
    imageCount,
    audioCount,
    items,
  };
}

function playlistTag(db) {
  const tag = db.prepare("SELECT TagId, Name FROM Tag WHERE Type = 2 ORDER BY TagId LIMIT 1").get();
  if (!tag) throw new PlaylistError("This file has no playlist in it.");
  return tag;
}

function loadItems(db, tagId) {
  const rows = db.prepare(
    `SELECT pi.PlaylistItemId AS id, pi.Label AS label, pi.Accuracy AS accuracy, pi.EndAction AS endAction,
            pi.ThumbnailFilePath AS thumbFile, tm.Position AS position
     FROM TagMap tm
     JOIN PlaylistItem pi ON pi.PlaylistItemId = tm.PlaylistItemId
     WHERE tm.TagId = ?
     ORDER BY tm.Position, pi.PlaylistItemId`,
  ).all(tagId);
  const locationOf = db.prepare(
    `SELECT l.LocationId AS locationId, l.Track AS track, l.KeySymbol AS keySymbol, l.MepsLanguage AS mepsLanguage,
            l.Type AS locationType, l.IssueTagNumber AS issueTagNumber, m.MajorMultimediaType AS majorType,
            m.BaseDurationTicks AS baseDurationTicks
     FROM PlaylistItemLocationMap m
     JOIN Location l ON l.LocationId = m.LocationId
     WHERE m.PlaylistItemId = ?
     LIMIT 1`,
  );
  const thumbOf = db.prepare(
    `SELECT IndependentMediaId AS mediaId, OriginalFilename AS originalFilename, MimeType AS mimeType, Hash AS hash
     FROM IndependentMedia WHERE FilePath = ?`,
  );
  const imageOf = db.prepare(
    `SELECT im.FilePath AS imageFile, im.MimeType AS mimeType, im.Hash AS hash, map.DurationTicks AS durationTicks
     FROM PlaylistItemIndependentMediaMap map
     JOIN IndependentMedia im ON im.IndependentMediaId = map.IndependentMediaId
     WHERE map.PlaylistItemId = ?
     LIMIT 1`,
  );
  return rows.map((row) => {
    const location = locationOf.get(row.id) || null;
    const thumb = row.thumbFile ? thumbOf.get(row.thumbFile) : null;
    const image = imageOf.get(row.id) || null;
    const kind = kindOf(location, image?.mimeType, thumb?.mimeType);
    return {
      id: Number(row.id),
      label: row.label,
      accuracy: Number(row.accuracy),
      endAction: Number(row.endAction),
      position: Number(row.position),
      thumbFile: row.thumbFile || null,
      thumbHash: thumb?.hash || null,
      mediaId: thumb?.mediaId != null ? Number(thumb.mediaId) : null,
      originalFilename: thumb?.originalFilename || null,
      imageFile: image?.imageFile || null,
      imageHash: image?.hash || null,
      imageDurationTicks: image ? Number(image.durationTicks) : null,
      locationId: location ? Number(location.locationId) : null,
      track: location?.track != null ? Number(location.track) : null,
      keySymbol: location?.keySymbol || null,
      mepsLanguage: location?.mepsLanguage != null ? Number(location.mepsLanguage) : null,
      locationType: location?.locationType != null ? Number(location.locationType) : null,
      issueTagNumber: location?.issueTagNumber != null ? Number(location.issueTagNumber) : null,
      majorType: location?.majorType != null ? Number(location.majorType) : null,
      baseDurationTicks: location?.baseDurationTicks != null ? Number(location.baseDurationTicks) : null,
      kind,
    };
  });
}

function kindOf(location, imageMime, thumbMime) {
  if (location) {
    if (location.majorType === 1 || location.locationType === 2) return "audio";
    return "video";
  }
  const mime = imageMime || thumbMime || "";
  if (mime.startsWith("video")) return "video";
  if (mime.startsWith("audio")) return "audio";
  return "image";
}

function withDb(dbBytes, fn) {
  const dir = mkdtempSync(join(tmpdir(), "jwtransit-"));
  const file = join(dir, "userData.db");
  writeFileSync(file, Buffer.from(dbBytes));
  const db = new DatabaseSync(file);
  let closed = false;
  try {
    db.exec("PRAGMA foreign_keys = ON");
    db.prepare("PRAGMA journal_mode = DELETE").get();
    const result = fn(db);
    const broken = db.prepare("PRAGMA foreign_key_check").all();
    if (broken.length) {
      throw new PlaylistError("The edited playlist database has a broken link and was not saved.");
    }
    const version = Number(db.prepare("PRAGMA user_version").get().user_version);
    if (version !== 16) throw new PlaylistError("The playlist database version changed unexpectedly.");
    db.close();
    closed = true;
    return { result, bytes: readFileSync(file) };
  } finally {
    if (!closed) {
      try { db.close(); } catch { /* already closed */ }
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

function rowId(result) {
  return Number(result.lastInsertRowid);
}

function toUint8(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  return new Uint8Array(bytes);
}
