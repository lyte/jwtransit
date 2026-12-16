// The public name is not known when the image is built. Link previews need an
// absolute picture address, so it is chosen per request: PUBLIC_URL when set,
// otherwise X-Forwarded-Proto with X-Forwarded-Host (or Host), otherwise the
// request origin. Same order as Phil-ament.

export const SHARE_IMAGE_PATH = "/jwtransit-share.jpg";
export const SHARE_ALT = "JWTransit: hand off and edit your JW Library playlist files";
export const SHARE_DESCRIPTION = "Hand off and edit your JW Library playlist files.";

function firstHeader(req, name) {
  const value = req.headers?.[name];
  if (!value) return "";
  const raw = Array.isArray(value) ? value[0] : value;
  return String(raw).split(",")[0]?.trim() ?? "";
}

function httpOrigin(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    if (url.username || url.password) return "";
    return url.origin;
  } catch {
    return "";
  }
}

function safeHostOrigin(protocol, host) {
  if (protocol !== "http" && protocol !== "https") return "";
  if (!host || host.length > 255 || /[\s/?#\\@]/.test(host)) return "";
  try {
    const url = new URL(`${protocol}://${host}`);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return "";
    if (url.protocol !== `${protocol}:`) return "";
    return url.origin;
  } catch {
    return "";
  }
}

export function publicOrigin(req, env = process.env) {
  const configured = httpOrigin(env.PUBLIC_URL ?? "");
  if (configured) return configured;
  const protocol = firstHeader(req, "x-forwarded-proto").toLowerCase();
  const host = firstHeader(req, "x-forwarded-host") || firstHeader(req, "host");
  const forwarded = safeHostOrigin(protocol, host);
  if (forwarded) return forwarded;
  const direct = req.socket?.encrypted ? "https" : "http";
  return safeHostOrigin(direct, firstHeader(req, "host"));
}

export function shareImageUrl(req, env = process.env) {
  const origin = publicOrigin(req, env);
  if (!origin) return "";
  return new URL(SHARE_IMAGE_PATH, `${origin}/`).href;
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

export function shareMeta(req, env = process.env) {
  const image = shareImageUrl(req, env);
  if (!image) return "";
  const alt = esc(SHARE_ALT);
  const src = esc(image);
  return [
    `<meta property="og:title" content="JWTransit" />`,
    `<meta property="og:description" content="${esc(SHARE_DESCRIPTION)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:image" content="${src}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${alt}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:image" content="${src}" />`,
    `<meta name="twitter:image:alt" content="${alt}" />`,
  ].join("\n    ");
}

export function withShareMeta(html, req, env = process.env) {
  const tags = shareMeta(req, env);
  if (!tags || html.includes('property="og:image"')) return html;
  return html.replace("</head>", `    ${tags}\n  </head>`);
}
