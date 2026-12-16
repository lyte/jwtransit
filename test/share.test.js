import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createApp } from "../server/index.js";
import { SHARE_ALT, publicOrigin, shareImageUrl } from "../server/origin.js";

function req(headers, encrypted = false) {
  return { headers, socket: { encrypted } };
}

describe("public origin", () => {
  it("uses PUBLIC_URL when it is set", () => {
    const origin = publicOrigin(req({
      "x-forwarded-proto": "http",
      "x-forwarded-host": "other.example",
      host: "127.0.0.1:7797",
    }), { PUBLIC_URL: "https://jwtransit.example.com/ignored/" });
    assert.equal(origin, "https://jwtransit.example.com");
  });

  it("ignores a PUBLIC_URL that is not an http(s) address and uses the forwarded host", () => {
    const origin = publicOrigin(req({
      "x-forwarded-proto": "https",
      "x-forwarded-host": "tunnel.example",
      host: "127.0.0.1:7797",
    }), { PUBLIC_URL: "jwtransit.example.com" });
    assert.equal(origin, "https://tunnel.example");
  });

  it("builds the origin from the first forwarded proto and host", () => {
    const request = req({
      "x-forwarded-proto": "HTTPS, http",
      "x-forwarded-host": "hall.example.com, internal",
      host: "127.0.0.1:7797",
    });
    assert.equal(publicOrigin(request, {}), "https://hall.example.com");
    assert.equal(shareImageUrl(request, {}), "https://hall.example.com/jwtransit-share.jpg");
  });

  it("falls back to Host when only the forwarded proto is set", () => {
    const origin = publicOrigin(req({
      "x-forwarded-proto": "https",
      host: "jwtransit.local:7787",
    }), {});
    assert.equal(origin, "https://jwtransit.local:7787");
  });

  it("drops a default port on the forwarded host", () => {
    const origin = publicOrigin(req({
      "x-forwarded-proto": "https",
      "x-forwarded-host": "hall.example.com:443",
    }), {});
    assert.equal(origin, "https://hall.example.com");
  });

  it("uses the request origin when a forwarded header is missing or unsafe", () => {
    assert.equal(publicOrigin(req({ host: "192.168.1.20:7787" }), {}), "http://192.168.1.20:7787");
    assert.equal(
      publicOrigin(req({
        "x-forwarded-proto": "https",
        "x-forwarded-host": "evil.example/jwtransit-share.jpg",
        host: "192.168.1.20:7787",
      }), {}),
      "http://192.168.1.20:7787",
    );
  });
});

describe("share tags", () => {
  let server;
  let base;
  let dataDir;

  before(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "jwtransit-share-"));
    server = createApp({ dataDir, catalog: { language() { return null; }, async list() { return []; }, async get() { return null; }, async cover() { return Buffer.alloc(0); } } });
    await server.store.ready();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => {
    server.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("serves the tags and the picture when the PIN is on and a host is forwarded", async () => {
    const enabled = await fetch(`${base}/api/pin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "enable", pin: "2468" }),
    });
    assert.equal(enabled.status, 200);

    const locked = await fetch(`${base}/api/playlists`);
    assert.equal(locked.status, 401);

    const page = await fetch(`${base}/`, {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "hall.example.com",
      },
    });
    assert.equal(page.status, 200);
    const html = await page.text();
    const image = "https://hall.example.com/jwtransit-share.jpg";
    assert.match(html, /<meta property="og:title" content="JWTransit" \/>/);
    assert.match(html, /<meta property="og:description" content="Hand off and edit your JW Library playlist files\." \/>/);
    assert.match(html, /<meta property="og:type" content="website" \/>/);
    assert.match(html, new RegExp(`<meta property="og:image" content="${image}" \\/>`));
    assert.match(html, /<meta property="og:image:width" content="1200" \/>/);
    assert.match(html, /<meta property="og:image:height" content="630" \/>/);
    assert.match(html, new RegExp(`<meta property="og:image:alt" content="${SHARE_ALT}" \\/>`));
    assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/);
    assert.match(html, new RegExp(`<meta name="twitter:image" content="${image}" \\/>`));
    assert.match(html, new RegExp(`<meta name="twitter:image:alt" content="${SHARE_ALT}" \\/>`));
    assert.ok(html.indexOf('property="og:image"') < html.indexOf("</head>"));

    const picture = await fetch(`${base}/jwtransit-share.jpg`);
    assert.equal(picture.status, 200);
    assert.match(picture.headers.get("content-type"), /image\/jpeg/);
    assert.ok((await picture.arrayBuffer()).byteLength > 1000);

    const retina = await fetch(`${base}/jwtransit-share@2x.jpg`);
    assert.equal(retina.status, 200);
    assert.match(retina.headers.get("content-type"), /image\/jpeg/);
  });
});
