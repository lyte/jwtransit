import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createApp } from "../server/index.js";
import { readPlaylist, readZip } from "../server/playlist.js";
import { lockoutMs } from "../server/store.js";

const images = readFileSync(new URL("./fixtures/Image_Only.jwlplaylist", import.meta.url));
const song49 = readFileSync(new URL("./fixtures/Video_and_Image_song49.jwlplaylist", import.meta.url));
const cover = readFileSync(new URL("./fixtures/song77-cover.jpg", import.meta.url));

const songs = [
  { track: 49, title: "49. Making Jehovah's Heart Glad", duration: 111.572, ticks: 1115720000, length: "1:51" },
  { track: 77, title: "77. Light in a Darkened World", duration: 162.935, ticks: 1629350000, length: "2:42" },
];

function catalog() {
  return {
    language(code) {
      return code === "E" ? { code: "E", meps: 0, name: "English" } : null;
    },
    async list() { return songs; },
    async get(_code, track) {
      const song = songs.find((item) => item.track === Number(track));
      if (!song) {
        const error = new Error(`Song ${track} isn't in the songbook for this language.`);
        error.status = 404;
        throw error;
      }
      return song;
    },
    async cover() { return cover; },
  };
}

describe("http", () => {
  let server;
  let base;
  let dataDir;
  let cookie = "";

  before(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "jwtransit-http-"));
    server = createApp({ dataDir, catalog: catalog() });
    await server.store.ready();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => {
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    const response = await fetch(base + path, { ...options, headers });
    const next = response.headers.getSetCookie?.() || [];
    for (const item of next) {
      const pair = item.split(";")[0];
      if (pair.startsWith("jwtransit=")) cookie = pair;
    }
    const type = response.headers.get("content-type") || "";
    const body = type.includes("json") ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, body, headers: response.headers };
  }

  it("serves the home page and keeps the PIN off", async () => {
    const page = await request("/");
    assert.equal(page.status, 200);
    assert.match(page.body.toString(), /JWTransit/);
    const status = await request("/api/auth/status");
    assert.equal(status.body.pinRequired, false);
    assert.equal(status.body.authenticated, true);
    const settings = await request("/api/settings");
    assert.equal(settings.body.language, "E");
    assert.equal(settings.body.pinEnabled, false);
  });

  it("uploads fixtures, edits a song, renames, and caps the recent list at 12", async () => {
    const first = await upload(images);
    assert.equal(first.body.playlist.name, "Image Only");
    assert.equal(first.body.playlist.imageCount, 2);
    assert.equal(first.body.playlist.videoCount, 0);
    assert.equal(first.body.playlist.items.length, 2);

    const second = await upload(song49);
    assert.equal(second.body.playlist.videoCount, 1);
    assert.equal(second.body.playlist.imageCount, 2);
    assert.equal(second.body.playlist.items[0].label, "49. Making Jehovah's Heart Glad");
    const thumb = await request(second.body.playlist.items[0].thumbUrl);
    assert.equal(thumb.status, 200);
    assert.ok(thumb.body.length > 100);
    const picture = second.body.playlist.items.find((item) => item.kind === "image");
    assert.ok(picture.fullUrl);
    assert.notEqual(picture.fullUrl, picture.thumbUrl);
    const full = await request(picture.fullUrl);
    const small = await request(picture.thumbUrl);
    assert.equal(full.status, 200);
    assert.ok(full.body.length > small.body.length);

    const saved = await request(`/api/playlists/${second.body.playlist.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ track: 77, name: "Kingdom Hall" }),
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.playlist.name, "Kingdom Hall");
    assert.equal(saved.body.playlist.items[0].label, "77. Light in a Darkened World");
    assert.equal(saved.body.playlist.videoCount, 1);

    const downloaded = await request(`/api/playlists/${second.body.playlist.id}/file`);
    assert.equal(downloaded.status, 200);
    assert.match(downloaded.headers.get("content-disposition"), /Kingdom_Hall\.jwlplaylist/);
    const view = readPlaylist(downloaded.body);
    assert.equal(view.items[0].track, 77);
    assert.equal(view.items[0].baseDurationTicks, 1629350000);
    assert.equal(view.items[0].mepsLanguage, 0);
    assert.equal(view.manifestHash, readPlaylist(song49).manifestHash);

    const added = await request(`/api/playlists/${first.body.playlist.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ track: 77 }),
    });
    assert.equal(added.body.playlist.items[0].track, 77);
    assert.equal(added.body.playlist.items[1].position, 1);
    assert.equal(added.body.playlist.imageCount, 2);

    for (let i = 0; i < 11; i += 1) await upload(images);
    const list = await request("/api/playlists");
    assert.equal(list.body.playlists.length, 12);
    const ids = list.body.playlists.map((playlist) => playlist.id);
    assert.equal(ids.includes(first.body.playlist.id), false);
  });

  it("creates image-only and song playlists, then rejects bad drafts", async () => {
    const files = (await import("../server/playlist.js")).readZip(images);
    const firstImage = Buffer.from(files["314C8194-3CA7-4043-A67C-B09F6D8EB544.jpg"]);
    const secondImage = Buffer.from(files["F624E4E9-84AC-4E76-B9EA-4BB86CCCE20B.jpg"]);

    const only = await create({
      name: "Created images",
      images: [
        { name: "one.jpg", bytes: firstImage, type: "image/jpeg" },
        { name: "two.jpg", bytes: secondImage, type: "image/jpeg" },
      ],
    });
    assert.equal(only.status, 201);
    assert.equal(only.body.playlist.name, "Created images");
    assert.equal(only.body.playlist.fileName, "Created_images.jwlplaylist");
    assert.equal(only.body.playlist.imageCount, 2);
    assert.equal(only.body.playlist.videoCount, 0);
    assert.deepEqual(only.body.playlist.items.map((item) => item.label), ["one.jpg", "two.jpg"]);
    const listed = await request("/api/playlists");
    assert.equal(listed.body.playlists[0].id, only.body.playlist.id);
    const downloaded = await request(`/api/playlists/${only.body.playlist.id}/file`);
    const view = readPlaylist(downloaded.body);
    assert.equal(view.name, "Created images");
    assert.equal(view.imageCount, 2);
    const thumb = await request(only.body.playlist.items[0].thumbUrl);
    assert.equal(thumb.status, 200);
    assert.ok(thumb.body.length > 100);

    const mixed = await create({
      name: "Song and pictures",
      track: 77,
      images: [
        { name: "two.jpg", bytes: secondImage, type: "image/jpeg" },
        { name: "one.jpg", bytes: firstImage, type: "image/jpeg" },
      ],
    });
    assert.equal(mixed.status, 201);
    assert.equal(mixed.body.playlist.videoCount, 1);
    assert.equal(mixed.body.playlist.imageCount, 2);
    assert.equal(mixed.body.playlist.items[0].label, "77. Light in a Darkened World");
    assert.equal(mixed.body.playlist.items[0].track, 77);
    assert.deepEqual(mixed.body.playlist.items.slice(1).map((item) => item.label), ["two.jpg", "one.jpg"]);
    const mixedFile = await request(`/api/playlists/${mixed.body.playlist.id}/file`);
    const mixedView = readPlaylist(mixedFile.body);
    assert.equal(mixedView.items[0].position, 0);
    assert.equal(mixedView.items[1].label, "two.jpg");
    assert.equal(mixedView.items[2].label, "one.jpg");
    assert.equal(mixedView.items[1].position, 1);

    const missing = await create({ name: "", images: [{ name: "one.jpg", bytes: firstImage, type: "image/jpeg" }] });
    assert.equal(missing.status, 400);
    assert.match(missing.body.error, /playlist name/);

    const empty = await create({ name: "Nothing here" });
    assert.equal(empty.status, 400);
    assert.match(empty.body.error, /song or at least one image/);

    const huge = Buffer.alloc(80 * 1024 * 1024 + 32, 7);
    huge[0] = 0xff;
    huge[1] = 0xd8;
    huge[2] = 0xff;
    const oversized = await create({
      name: "Too big",
      images: [{ name: "huge.jpg", bytes: huge, type: "image/jpeg" }],
    });
    assert.equal(oversized.status, 413);
    assert.match(oversized.body.error, /80 MB/);

    const webp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAAAAQBxAREYiI/gcA", "base64");
    const rejected = await create({
      name: "No webp",
      images: [{ name: "photo.webp", bytes: webp, type: "image/webp" }],
    });
    assert.equal(rejected.status, 400);
    assert.match(rejected.body.error, /JPEG or PNG/);
  });

  it("edits an uploaded song, video, and image playlist through the full editor", async () => {
    const uploaded = await upload(song49);
    assert.equal(uploaded.status, 201);
    const playlist = uploaded.body.playlist;
    assert.equal(playlist.items[0].track, 49);
    assert.equal(playlist.videoCount, 1);
    assert.equal(playlist.imageCount, 2);
    const kept = playlist.items[2];
    const removed = playlist.items[1];
    const files = readZip(song49);
    const firstImage = Buffer.from(readZip(images)["314C8194-3CA7-4043-A67C-B09F6D8EB544.jpg"]);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

    const saved = await edit(playlist.id, {
      name: "Edited hall",
      items: [
        { id: kept.id },
        { image: 0 },
        { image: 1 },
      ],
      images: [
        { name: "added.jpg", bytes: firstImage, type: "image/jpeg" },
        { name: "added.png", bytes: png, type: "image/png" },
      ],
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.playlist.name, "Edited hall");
    assert.equal(saved.body.playlist.videoCount, 0);
    assert.equal(saved.body.playlist.imageCount, 3);
    assert.deepEqual(saved.body.playlist.items.map((item) => item.label), [kept.label, "added.jpg", "added.png"]);

    const downloaded = await request(`/api/playlists/${playlist.id}/file`);
    const view = readPlaylist(downloaded.body);
    assert.equal(view.name, "Edited hall");
    assert.equal(view.userVersion, 16);
    assert.deepEqual(view.items.map((item) => item.position), [0, 1, 2]);
    const packed = readZip(downloaded.body);
    const original = readPlaylist(song49);
    assert.equal(packed[original.items[0].thumbFile], undefined);
    assert.equal(packed[original.items[1].thumbFile], undefined);
    assert.equal(packed[original.items[1].imageFile], undefined);
    assert.equal(Buffer.compare(Buffer.from(packed[original.items[2].imageFile]), Buffer.from(files[original.items[2].imageFile])), 0);

    const keptSong = await upload(song49);
    const withSong = await edit(keptSong.body.playlist.id, {
      name: "Song stays",
      track: 77,
      items: [
        { song: true },
        { id: keptSong.body.playlist.items[2].id },
        { id: keptSong.body.playlist.items[1].id },
      ],
    });
    assert.equal(withSong.status, 200);
    assert.equal(withSong.body.playlist.items[0].track, 77);
    assert.equal(withSong.body.playlist.videoCount, 1);
    assert.deepEqual(withSong.body.playlist.items.slice(1).map((item) => item.label), [
      keptSong.body.playlist.items[2].label,
      keptSong.body.playlist.items[1].label,
    ]);
    const songFile = await request(`/api/playlists/${keptSong.body.playlist.id}/file`);
    const songView = readPlaylist(songFile.body);
    assert.equal(songView.items[0].position, 0);
    assert.equal(songView.items[0].track, 77);

    const empty = await edit(playlist.id, { name: "Empty", items: [] });
    assert.equal(empty.status, 400);
    assert.match(empty.body.error, /at least one item/);

    const webp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAAAAQBxAREYiI/gcA", "base64");
    const rejected = await edit(playlist.id, {
      name: "No webp",
      items: [{ id: saved.body.playlist.items[0].id }, { image: 0 }],
      images: [{ name: "photo.webp", bytes: webp, type: "image/webp" }],
    });
    assert.equal(rejected.status, 400);
    assert.match(rejected.body.error, /JPEG or PNG/);
  });

  it("requires the PIN only after it is turned on, and locks repeated misses", async () => {
    assert.equal(lockoutMs(4), 0);
    assert.equal(lockoutMs(5), 30_000);
    assert.equal(lockoutMs(6), 60_000);

    const listed = await request("/api/playlists");
    const fullUrl = listed.body.playlists.flatMap((playlist) => playlist.items).find((item) => item.fullUrl)?.fullUrl;
    assert.ok(fullUrl);

    const enabled = await request("/api/pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "enable", pin: "1234" }),
    });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.body.pinEnabled, true);
    cookie = "";
    const blocked = await request("/api/playlists");
    assert.equal(blocked.status, 401);
    assert.equal(blocked.body.pinRequired, true);
    const blockedImage = await request(fullUrl);
    assert.equal(blockedImage.status, 401);
    const blockedCreate = await create({ name: "Secret", track: 49 });
    assert.equal(blockedCreate.status, 401);
    assert.equal(blockedCreate.body.pinRequired, true);

    const wrong = await request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "0000" }),
    });
    assert.equal(wrong.status, 401);

    const right = await request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "1234" }),
    });
    assert.equal(right.status, 200);
    const again = await request("/api/playlists");
    assert.equal(again.status, 200);
    const opened = await request(fullUrl);
    assert.equal(opened.status, 200);
    assert.ok(opened.body.length > 100);

    await request("/api/auth/logout", { method: "POST" });
    for (let i = 0; i < 5; i += 1) {
      await request("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: "9999" }),
      });
    }
    const locked = await request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "1234" }),
    });
    assert.equal(locked.status, 429);
    assert.ok(locked.body.retryAfter >= 1);
  });

  async function upload(bytes) {
    const boundary = "jwtransit";
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="playlist.jwlplaylist"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return request("/api/playlists", {
      method: "POST",
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body,
    });
  }

  async function edit(id, { name, track, items = [], images = [] }) {
    const boundary = "jwtransitedit";
    const parts = [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\n${name ?? ""}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="items"\r\n\r\n${JSON.stringify(items)}\r\n`),
    ];
    if (track != null) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="track"\r\n\r\n${track}\r\n`));
    }
    for (const image of images) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${image.name}"\r\nContent-Type: ${image.type || "application/octet-stream"}\r\n\r\n`));
      parts.push(image.bytes);
      parts.push(Buffer.from("\r\n"));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    return request(`/api/playlists/${id}`, {
      method: "POST",
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body: Buffer.concat(parts),
    });
  }

  async function create({ name, track, images = [] }) {
    const boundary = "jwtransitcreate";
    const parts = [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\n${name ?? ""}\r\n`),
    ];
    if (track != null) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="track"\r\n\r\n${track}\r\n`));
    }
    for (const image of images) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${image.name}"\r\nContent-Type: ${image.type || "application/octet-stream"}\r\n\r\n`));
      parts.push(image.bytes);
      parts.push(Buffer.from("\r\n"));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    return request("/api/playlists/create", {
      method: "POST",
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
      body: Buffer.concat(parts),
    });
  }
});
