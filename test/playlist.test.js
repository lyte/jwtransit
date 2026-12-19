import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { unpaddedSha256 } from "../server/hash.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createPlaylist, readPlaylist, readZip, writePlaylist } from "../server/playlist.js";
import { letterboxFit } from "../public/letterbox.js";
import { parseCatalog } from "../server/songs.js";
import { formatLength } from "../server/time.js";

const song49 = readFileSync(new URL("./fixtures/Video_and_Image_song49.jwlplaylist", import.meta.url));
const song77 = readFileSync(new URL("./fixtures/Video_and_Image_song77.jwlplaylist", import.meta.url));
const images = readFileSync(new URL("./fixtures/Image_Only.jwlplaylist", import.meta.url));
const cover = readFileSync(new URL("./fixtures/song77-cover.jpg", import.meta.url));
const COVER_HASH = "cbe13a354133d8453e30c21c9cc823128b2bd8b5c90a383eec0389d85d87ec";

const song77Meta = {
  track: 77,
  title: "77. Light in a Darkened World",
  ticks: 1629350000,
  mepsLanguage: 0,
  coverBytes: cover,
};

function refHash(bytes) {
  return [...createHash("sha256").update(bytes).digest()].map((byte) => byte.toString(16)).join("");
}

function songFields(item) {
  return {
    label: item.label,
    track: item.track,
    keySymbol: item.keySymbol,
    mepsLanguage: item.mepsLanguage,
    locationType: item.locationType,
    issueTagNumber: item.issueTagNumber,
    majorType: item.majorType,
    baseDurationTicks: item.baseDurationTicks,
    endAction: item.endAction,
    accuracy: item.accuracy,
    position: item.position,
    kind: item.kind,
    thumbHash: item.thumbHash,
  };
}

function imageFields(item) {
  return {
    label: item.label,
    position: item.position,
    kind: item.kind,
    endAction: item.endAction,
    accuracy: item.accuracy,
    thumbHash: item.thumbHash,
    imageHash: item.imageHash,
    imageDurationTicks: item.imageDurationTicks,
    thumbFile: item.thumbFile,
    imageFile: item.imageFile,
  };
}

describe("playlist files", () => {
  it("hashes song covers the way JW Library does", () => {
    assert.equal(unpaddedSha256(cover), refHash(cover));
    assert.equal(unpaddedSha256(cover), COVER_HASH);
    assert.notEqual(unpaddedSha256(cover), createHash("sha256").update(cover).digest("hex"));
  });

  it("reads the fixture counts and labels", () => {
    const only = readPlaylist(images);
    assert.equal(only.name, "Image Only");
    assert.equal(only.videoCount, 0);
    assert.equal(only.imageCount, 2);
    assert.deepEqual(only.items.map((item) => item.label), [
      "202026407_univ_cnt_1.jpg",
      "202026407_univ_cnt_2.jpg",
    ]);

    const with49 = readPlaylist(song49);
    assert.equal(with49.name, "Video and Image");
    assert.equal(with49.videoCount, 1);
    assert.equal(with49.imageCount, 2);
    assert.equal(with49.items[0].label, "49. Making Jehovah's Heart Glad");
    assert.equal(with49.items[0].baseDurationTicks, 1115720000);
    assert.equal(with49.userVersion, 16);

    const with77 = readPlaylist(song77);
    assert.equal(with77.items[0].label, "77. Light in a Darkened World");
    assert.equal(with77.items[0].track, 77);
    assert.equal(with77.items[0].thumbHash, COVER_HASH);
    assert.equal(with77.items[0].baseDurationTicks, 1629350000);
  });

  it("replacing song 49 with 77 matches the hand-made playlist", () => {
    const edited = writePlaylist(song49, { song: song77Meta }, new Date("2026-12-16T12:00:00Z"));
    const view = readPlaylist(edited);
    const reference = readPlaylist(song77);
    const source = readPlaylist(song49);

    assert.equal(view.manifestHash, source.manifestHash);
    assert.equal(view.fileName, "Video_and_Image.jwlplaylist");
    assert.equal(view.name, "Video and Image");
    assert.equal(view.userVersion, 16);
    assert.equal(view.videoCount, 1);
    assert.equal(view.imageCount, 2);
    assert.deepEqual(songFields(view.items[0]), songFields(reference.items[0]));
    assert.deepEqual(view.items.slice(1).map(imageFields), source.items.slice(1).map(imageFields));
    assert.equal(view.items.filter((item) => item.locationId != null).length, 1);

    const files = readZip(edited);
    const before = readZip(song49);
    assert.equal(files[source.items[0].thumbFile], undefined);
    const coverName = view.items[0].thumbFile;
    assert.equal(Buffer.compare(Buffer.from(files[coverName]), cover), 0);
    for (const item of source.items.slice(1)) {
      for (const name of new Set([item.thumbFile, item.imageFile])) {
        assert.equal(Buffer.compare(Buffer.from(files[name]), Buffer.from(before[name])), 0);
      }
    }
    assert.ok(files["default_thumbnail.png"]);
  });

  it("adds song 77 to an image-only playlist in first place", () => {
    const edited = writePlaylist(images, { song: song77Meta }, new Date("2026-12-16T12:00:00Z"));
    const view = readPlaylist(edited);
    const source = readPlaylist(images);
    const reference = readPlaylist(song77);

    assert.equal(view.name, "Image Only");
    assert.equal(view.manifestHash, source.manifestHash);
    assert.equal(view.videoCount, 1);
    assert.equal(view.imageCount, 2);
    assert.equal(view.items[0].position, 0);
    assert.deepEqual(songFields(view.items[0]), { ...songFields(reference.items[0]), position: 0 });
    assert.deepEqual(
      view.items.slice(1).map(imageFields),
      source.items.map((item, index) => ({ ...imageFields(item), position: index + 1 })),
    );

    const again = writePlaylist(edited, {
      song: {
        track: 49,
        title: "49. Making Jehovah's Heart Glad",
        ticks: 1115720000,
        mepsLanguage: 0,
        coverBytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      },
    });
    const replaced = readPlaylist(again);
    assert.equal(replaced.items.filter((item) => item.track != null).length, 1);
    assert.equal(replaced.items[0].track, 49);
    assert.equal(replaced.items[0].label, "49. Making Jehovah's Heart Glad");
    assert.equal(replaced.imageCount, 2);
  });

  it("renames the tag and the manifest file name without touching the hash", () => {
    const edited = writePlaylist(song49, { name: "Midweek meeting" });
    const view = readPlaylist(edited);
    assert.equal(view.name, "Midweek meeting");
    assert.equal(view.fileName, "Midweek_meeting.jwlplaylist");
    assert.equal(view.manifestHash, readPlaylist(song49).manifestHash);
    assert.equal(view.items[0].label, "49. Making Jehovah's Heart Glad");
  });
});

describe("create playlist", () => {
  const source = readZip(images);
  const firstImage = Buffer.from(source["314C8194-3CA7-4043-A67C-B09F6D8EB544.jpg"]);
  const secondImage = Buffer.from(source["F624E4E9-84AC-4E76-B9EA-4BB86CCCE20B.jpg"]);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const webp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAAAAQBxAREYiI/gcA", "base64");

  function inspectCreated(bytes) {
    const files = readZip(bytes);
    const dir = mkdtempSync(join(tmpdir(), "jwtransit-create-"));
    const file = join(dir, "userData.db");
    writeFileSync(file, files["userData.db"]);
    const db = new DatabaseSync(file);
    try {
      db.exec("PRAGMA foreign_keys = ON");
      return {
        files,
        version: Number(db.prepare("PRAGMA user_version").get().user_version),
        broken: db.prepare("PRAGMA foreign_key_check").all(),
        tag: db.prepare("SELECT TagId, Type, Name FROM Tag WHERE Type = 2").get(),
        media: db.prepare("SELECT IndependentMediaId, OriginalFilename, FilePath, MimeType, Hash FROM IndependentMedia ORDER BY IndependentMediaId").all(),
        items: db.prepare("SELECT PlaylistItemId, Label, Accuracy, EndAction, ThumbnailFilePath FROM PlaylistItem ORDER BY PlaylistItemId").all(),
        imageMap: db.prepare("SELECT PlaylistItemId, IndependentMediaId, DurationTicks FROM PlaylistItemIndependentMediaMap ORDER BY PlaylistItemId").all(),
        tagMap: db.prepare("SELECT PlaylistItemId, Position FROM TagMap ORDER BY Position").all(),
        lastModified: db.prepare("SELECT LastModified FROM LastModified").get(),
        manifest: JSON.parse(new TextDecoder().decode(files["manifest.json"])),
      };
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("builds an image-only schema-16 playlist from the Image Only shell", () => {
    const created = createPlaylist({
      name: "Hall pictures",
      images: [
        { name: "first.jpg", bytes: firstImage },
        { name: "second.jpg", bytes: secondImage },
      ],
    }, new Date("2026-12-19T12:00:00Z"));
    const view = readPlaylist(created);
    const inspected = inspectCreated(created);

    assert.equal(view.name, "Hall pictures");
    assert.equal(view.fileName, "Hall_pictures.jwlplaylist");
    assert.equal(view.schemaVersion, 16);
    assert.equal(view.userVersion, 16);
    assert.equal(view.videoCount, 0);
    assert.equal(view.imageCount, 2);
    assert.deepEqual(view.items.map((item) => item.label), ["first.jpg", "second.jpg"]);
    assert.deepEqual(view.items.map((item) => item.position), [0, 1]);
    assert.equal(view.items[0].kind, "image");
    assert.equal(view.items[0].accuracy, 1);
    assert.equal(view.items[0].endAction, 2);
    assert.equal(view.items[0].imageDurationTicks, 40000000);
    assert.equal(view.items[0].thumbFile, view.items[0].imageFile);
    assert.equal(view.items[0].imageHash, unpaddedSha256(firstImage));
    assert.equal(Buffer.compare(Buffer.from(inspected.files[view.items[0].imageFile]), firstImage), 0);
    assert.equal(inspected.version, 16);
    assert.deepEqual(inspected.broken, []);
    assert.equal(inspected.tag.Name, "Hall pictures");
    assert.equal(inspected.manifest.userDataBackup.schemaVersion, 16);
    assert.equal(inspected.manifest.name, "Hall_pictures.jwlplaylist");
    assert.equal(inspected.media.length, 2);
    assert.equal(inspected.media[0].MimeType, "image/jpeg");
    assert.equal(inspected.media[0].Hash, unpaddedSha256(firstImage));
    assert.equal(inspected.items[0].Accuracy, 1);
    assert.equal(inspected.items[0].EndAction, 2);
    assert.equal(inspected.items[0].ThumbnailFilePath, inspected.media[0].FilePath);
    assert.equal(inspected.imageMap[0].DurationTicks, 40000000);
    assert.deepEqual(inspected.tagMap.map((row) => Number(row.Position)), [0, 1]);
    assert.equal(inspected.lastModified.LastModified, "2026-12-19T12:00:00Z");
    assert.ok(inspected.files["default_thumbnail.png"]);
    assert.equal(inspected.files["314C8194-3CA7-4043-A67C-B09F6D8EB544.jpg"], undefined);
  });

  it("keeps a song first and stores reordered images beneath it", () => {
    const created = createPlaylist({
      name: "Midweek meeting",
      images: [
        { name: "second.jpg", bytes: secondImage },
        { name: "first.png", bytes: png },
      ],
      song: song77Meta,
    }, new Date("2026-12-19T12:00:00Z"));
    const view = readPlaylist(created);
    const inspected = inspectCreated(created);
    const reference = readPlaylist(song77);

    assert.equal(view.name, "Midweek meeting");
    assert.equal(view.fileName, "Midweek_meeting.jwlplaylist");
    assert.equal(view.videoCount, 1);
    assert.equal(view.imageCount, 2);
    assert.equal(view.items[0].position, 0);
    assert.deepEqual(songFields(view.items[0]), { ...songFields(reference.items[0]), position: 0 });
    assert.deepEqual(view.items.slice(1).map((item) => item.label), ["second.jpg", "first.png"]);
    assert.deepEqual(view.items.slice(1).map((item) => item.position), [1, 2]);
    assert.equal(view.items.filter((item) => item.locationId != null).length, 1);
    assert.equal(inspected.media.find((row) => row.MimeType === "image/png")?.Hash, unpaddedSha256(png));
    assert.deepEqual(inspected.broken, []);
    assert.equal(inspected.version, 16);

    const withSong = writePlaylist(createPlaylist({
      name: "Image Only",
      images: [
        { name: "202026407_univ_cnt_1.jpg", bytes: firstImage },
        { name: "202026407_univ_cnt_2.jpg", bytes: secondImage },
      ],
    }), { song: song77Meta }, new Date("2026-12-16T12:00:00Z"));
    const added = readPlaylist(withSong);
    assert.equal(added.items[0].track, 77);
    assert.equal(added.items[0].position, 0);
    assert.equal(added.imageCount, 2);
    assert.deepEqual(added.items.slice(1).map((item) => item.position), [1, 2]);
  });

  it("rejects a missing name, an empty playlist, an oversized image set, and WebP files", () => {
    assert.throws(() => createPlaylist({ name: "  ", images: [{ name: "a.jpg", bytes: firstImage }] }), /playlist name/);
    assert.throws(() => createPlaylist({ name: "Empty" }), /song or at least one image/);
    const huge = Buffer.alloc(80 * 1024 * 1024 + 1, 1);
    huge[0] = 0xff;
    huge[1] = 0xd8;
    huge[2] = 0xff;
    assert.throws(() => createPlaylist({ name: "Too big", images: [{ name: "huge.jpg", bytes: huge }] }), /80 MB/);
    assert.throws(
      () => createPlaylist({ name: "No webp", images: [{ name: "photo.webp", bytes: webp }] }),
      /JPEG or PNG/,
    );
  });
});

describe("edit playlist", () => {
  const source = readZip(images);
  const firstImage = Buffer.from(source["314C8194-3CA7-4043-A67C-B09F6D8EB544.jpg"]);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const webp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAAAAQBxAREYiI/gcA", "base64");

  function inspectEdited(bytes) {
    const files = readZip(bytes);
    const dir = mkdtempSync(join(tmpdir(), "jwtransit-edit-"));
    const file = join(dir, "userData.db");
    writeFileSync(file, files["userData.db"]);
    const db = new DatabaseSync(file);
    try {
      db.exec("PRAGMA foreign_keys = ON");
      return {
        files,
        version: Number(db.prepare("PRAGMA user_version").get().user_version),
        broken: db.prepare("PRAGMA foreign_key_check").all(),
        tag: db.prepare("SELECT Name FROM Tag WHERE Type = 2").get(),
        media: db.prepare("SELECT FilePath FROM IndependentMedia").all().map((row) => row.FilePath),
        items: db.prepare("SELECT PlaylistItemId FROM PlaylistItem").all(),
        tagMap: db.prepare("SELECT PlaylistItemId, Position FROM TagMap ORDER BY Position").all(),
        locations: db.prepare("SELECT LocationId FROM Location").all(),
        lastModified: db.prepare("SELECT LastModified FROM LastModified").get(),
        manifest: JSON.parse(new TextDecoder().decode(files["manifest.json"])),
      };
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("deletes the song, reorders items, drops an image, adds pictures, and keeps the remaining media", () => {
    const original = readPlaylist(song49);
    const kept = original.items[2];
    const removed = original.items[1];
    const edited = writePlaylist(song49, {
      name: "Hall edit",
      items: [
        { id: kept.id },
        { image: 0 },
        { image: 1 },
      ],
      images: [
        { name: "added.jpg", bytes: firstImage },
        { name: "added.png", bytes: png },
      ],
    }, new Date("2026-12-19T18:00:00Z"));
    const view = readPlaylist(edited);
    const inspected = inspectEdited(edited);

    assert.equal(view.name, "Hall edit");
    assert.equal(view.fileName, "Hall_edit.jwlplaylist");
    assert.equal(view.userVersion, 16);
    assert.equal(view.videoCount, 0);
    assert.equal(view.imageCount, 3);
    assert.deepEqual(view.items.map((item) => item.label), [kept.label, "added.jpg", "added.png"]);
    assert.deepEqual(view.items.map((item) => item.position), [0, 1, 2]);
    assert.equal(view.items[0].imageHash, kept.imageHash);
    assert.equal(view.items[0].thumbHash, kept.thumbHash);
    assert.equal(inspected.version, 16);
    assert.deepEqual(inspected.broken, []);
    assert.equal(inspected.tag.Name, "Hall edit");
    assert.equal(inspected.locations.length, 0);
    assert.equal(inspected.lastModified.LastModified, "2026-12-19T18:00:00Z");
    assert.equal(inspected.manifest.name, "Hall_edit.jwlplaylist");
    assert.equal(inspected.manifest.userDataBackup.lastModifiedDate, "2026-12-19T18:00:00+0000");
    assert.equal(inspected.files[original.items[0].thumbFile], undefined);
    assert.equal(inspected.files[removed.thumbFile], undefined);
    assert.equal(inspected.files[removed.imageFile], undefined);
    assert.equal(Buffer.compare(Buffer.from(inspected.files[kept.thumbFile]), Buffer.from(readZip(song49)[kept.thumbFile])), 0);
    assert.equal(Buffer.compare(Buffer.from(inspected.files[kept.imageFile]), Buffer.from(readZip(song49)[kept.imageFile])), 0);
    assert.ok(inspected.files["default_thumbnail.png"]);
    assert.equal(inspected.media.includes(removed.imageFile), false);
    assert.equal(inspected.tagMap.length, 3);
  });

  it("keeps the song first while reordering remaining items and adding an image", () => {
    const original = readPlaylist(song49);
    const edited = writePlaylist(song49, {
      song: song77Meta,
      items: [
        { id: original.items[0].id },
        { id: original.items[2].id },
        { id: original.items[1].id },
        { image: 0 },
      ],
      images: [{ name: "extra.jpg", bytes: firstImage }],
    });
    const view = readPlaylist(edited);
    const inspected = inspectEdited(edited);
    assert.equal(view.items[0].track, 77);
    assert.equal(view.items[0].position, 0);
    assert.deepEqual(view.items.slice(1).map((item) => item.label), [
      original.items[2].label,
      original.items[1].label,
      "extra.jpg",
    ]);
    assert.equal(view.videoCount, 1);
    assert.equal(view.imageCount, 3);
    assert.deepEqual(inspected.broken, []);
    assert.equal(inspected.version, 16);
    const before = readZip(song49);
    assert.equal(
      Buffer.compare(Buffer.from(inspected.files[original.items[1].imageFile]), Buffer.from(before[original.items[1].imageFile])),
      0,
    );
  });

  it("rejects an empty edit and a WebP image", () => {
    const original = readPlaylist(song49);
    assert.throws(
      () => writePlaylist(song49, { items: [], images: [] }),
      /at least one item/,
    );
    assert.throws(
      () => writePlaylist(song49, {
        items: [{ id: original.items[1].id }, { image: 0 }],
        images: [{ name: "photo.webp", bytes: webp }],
      }),
      /JPEG or PNG/,
    );
  });
});

describe("letterbox fit", () => {
  it("fits portrait, landscape, 4:3, square, small, and exact 16:9 images into 1920×1080", () => {
    const portrait = letterboxFit(1080, 1920);
    assert.equal(portrait.scale, 1080 / 1920);
    assert.equal(portrait.width, 607.5);
    assert.equal(portrait.height, 1080);
    assert.equal(portrait.x, 656.25);
    assert.equal(portrait.y, 0);

    const landscape = letterboxFit(1920, 800);
    assert.equal(landscape.scale, 1);
    assert.equal(landscape.width, 1920);
    assert.equal(landscape.height, 800);
    assert.equal(landscape.x, 0);
    assert.equal(landscape.y, 140);

    const fourThree = letterboxFit(1600, 1200);
    assert.equal(fourThree.scale, 0.9);
    assert.equal(fourThree.width, 1440);
    assert.equal(fourThree.height, 1080);
    assert.equal(fourThree.x, 240);
    assert.equal(fourThree.y, 0);

    const square = letterboxFit(1000, 1000);
    assert.equal(square.scale, 1.08);
    assert.equal(square.width, 1080);
    assert.equal(square.height, 1080);
    assert.equal(square.x, 420);
    assert.equal(square.y, 0);

    const small = letterboxFit(800, 600);
    assert.equal(small.scale, 1.8);
    assert.equal(small.width, 1440);
    assert.equal(small.height, 1080);
    assert.equal(small.x, 240);
    assert.equal(small.y, 0);

    const exact = letterboxFit(1920, 1080);
    assert.equal(exact.scale, 1);
    assert.equal(exact.width, 1920);
    assert.equal(exact.height, 1080);
    assert.equal(exact.x, 0);
    assert.equal(exact.y, 0);
  });
});

describe("song catalog", () => {
  it("reads titles and durations from the mediator category", () => {
    const songs = parseCatalog({
      category: {
        media: [
          { languageAgnosticNaturalKey: "pub-sjjm_77_VIDEO", title: "77. Light in a Darkened World", duration: 162.935 },
          { languageAgnosticNaturalKey: "pub-sjjm_49_VIDEO", title: "49. Making Jehovah's Heart Glad", duration: 111.572 },
        ],
      },
    });
    assert.equal(songs[0].track, 49);
    assert.equal(songs[0].ticks, 1115720000);
    assert.equal(songs[0].length, "1:51");
    assert.equal(songs[1].ticks, 1629350000);
    assert.equal(formatLength(162.935), "2:42");
  });
});
