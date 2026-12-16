import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { unpaddedSha256 } from "../server/hash.js";
import { readPlaylist, readZip, writePlaylist } from "../server/playlist.js";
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
