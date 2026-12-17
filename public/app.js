const app = document.querySelector("#app");
const live = document.querySelector("#live");
const themeMeta = document.querySelector('meta[name="theme-color"]');

const icon = {
  gear: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>`,
  up: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>`,
  down: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5 5-5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>`,
  edit: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2 2 0 0 0-3-3L5 17z"/><path d="M14.5 7.5l2 2"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/></svg>`,
  back: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7.5"/></svg>`,
  del: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12H8"/><path d="M11 8l-4 4 4 4"/><path d="M4 6v12"/></svg>`,
};

const state = {
  theme: loadTheme(),
  auth: { pinRequired: false, authenticated: true },
  playlists: [],
  settings: null,
  languages: [],
  view: "home",
  sheet: null,
  dialog: null,
  songs: [],
  songsRtl: false,
  query: "",
  pick: null,
  songsError: "",
  pin: "",
  pinStage: "enter",
  pinFirst: "",
  pinMode: "login",
  pinError: "",
  busy: false,
  error: "",
  booted: false,
  viewer: null,
  viewerReturn: "",
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function loadTheme() {
  try {
    const data = JSON.parse(localStorage.getItem("jwtransit-settings") || "{}");
    if (data.theme === "light" || data.theme === "dark" || data.theme === "system") return data.theme;
  } catch { /* keep system */ }
  return "system";
}

function saveTheme(theme) {
  state.theme = theme;
  try {
    localStorage.setItem("jwtransit-settings", JSON.stringify({ theme }));
  } catch { /* private mode */ }
  applyTheme();
}

function resolveTheme(choice) {
  if (choice === "dark" || choice === "light") return choice;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme() {
  const theme = resolveTheme(state.theme);
  document.documentElement.dataset.theme = theme;
  themeMeta?.setAttribute("content", theme === "dark" ? "#6672C9" : "#3F4C9A");
}

function needsLogin() {
  return state.auth.pinRequired && !state.auth.authenticated;
}

function say(message) {
  if (live) live.textContent = message;
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body = options.body;
  if (body && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }
  const response = await fetch(url, { method: options.method || "GET", headers, body });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && data.pinRequired) {
    state.auth = { pinRequired: true, authenticated: false };
    state.view = "home";
    state.sheet = null;
    render();
  }
  if (!response.ok) {
    const error = new Error(data.error || "Something went wrong.");
    error.retryAfter = data.retryAfter;
    error.status = response.status;
    throw error;
  }
  return data;
}

function countsOf(items) {
  return {
    videoCount: items.filter((item) => item.kind === "video").length,
    imageCount: items.filter((item) => item.kind === "image").length,
    audioCount: items.filter((item) => item.kind === "audio").length,
  };
}

function countsText(counts) {
  const parts = [];
  if (counts.videoCount) parts.push(`${counts.videoCount} video${counts.videoCount === 1 ? "" : "s"}`);
  if (counts.audioCount) parts.push(`${counts.audioCount} audio${counts.audioCount === 1 ? "" : "s"}`);
  if (counts.imageCount) parts.push(`${counts.imageCount} image${counts.imageCount === 1 ? "" : "s"}`);
  return parts.length ? parts.join(" · ") : "Empty playlist";
}

function shortDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function songOf(items) {
  return items.find((item) => item.track != null) || null;
}

function languageLabel(language) {
  if (language.vernacular && language.vernacular !== language.name) {
    return `${language.name} · ${language.vernacular}`;
  }
  if (language.name.toLowerCase() === language.code.toLowerCase() || language.name.length <= 3) {
    return `${language.name} (${language.code})`;
  }
  return language.name;
}

function header() {
  const login = needsLogin();
  const back = !login && (state.view === "settings" || state.view === "songs" || state.view === "pin");
  const gear = login
    ? `<span class="icon-btn gear" aria-hidden="true">${icon.gear}</span>`
    : `<button type="button" class="icon-btn gear${state.view === "settings" ? " on" : ""}" data-action="settings" aria-label="Settings">${icon.gear}</button>`;
  return `<header class="hdr">
    ${back ? `<button type="button" class="icon-btn back" data-action="back" aria-label="Back">${icon.back}</button>` : ""}
    <div class="logo-wrap">
      <img class="logo" src="/logo.svg" alt="JWTransit" />
    </div>
    ${gear}
  </header>`;
}

function thumbs(items, scope) {
  if (!items.length) return "";
  return `<div class="items">${items.map((item, index) => {
    const full = item.fullUrl || item.thumbUrl;
    const thumbId = `thumb-${scope}-${item.id}-${index}`;
    const picture = item.thumbUrl
      ? `<span class="thumb"><img src="${esc(item.thumbUrl)}" alt=""></span>`
      : `<span class="thumb fallback">${esc(item.label)}</span>`;
    if (!full) {
      return `<div class="item">${picture}<div class="lbl">${esc(item.label)}</div></div>`;
    }
    return `<button type="button" class="item thumb-open" id="${esc(thumbId)}" data-action="view-image" data-full="${esc(full)}" data-label="${esc(item.label)}" data-return="${esc(thumbId)}" aria-label="View ${esc(item.label)}">
      ${picture}
      <span class="lbl">${esc(item.label)}</span>
    </button>`;
  }).join("")}</div>`;
}

function iconSet(playlist) {
  return `<div class="icons">
    <a class="ic" href="/api/playlists/${esc(playlist.id)}/file" aria-label="Download ${esc(playlist.name)}">${icon.down}</a>
    <button type="button" class="ic" data-action="edit" data-id="${esc(playlist.id)}" aria-label="Edit ${esc(playlist.name)}">${icon.edit}</button>
    <button type="button" class="ic danger" data-action="delete" data-id="${esc(playlist.id)}" aria-label="Delete ${esc(playlist.name)}">${icon.trash}</button>
  </div>`;
}

function home() {
  const current = state.playlists[0];
  const recent = state.playlists.slice(1);
  const banner = state.error ? `<p class="banner" role="alert">${esc(state.error)}</p>` : "";
  const upload = `<button type="button" class="upload${current ? " small" : ""}" data-action="upload" ${state.busy ? "disabled" : ""}>
    ${icon.up}<span>${state.busy ? "UPLOADING" : "UPLOAD"}</span></button>
    <input id="file" class="visually-hidden" type="file" accept=".jwlplaylist,application/zip" />`;
  if (!state.booted) {
    return `<div class="main">${banner}${upload}<p class="empty-note">Loading…</p></div>`;
  }
  const card = current ? `<article class="card">
    <div class="row">
      <div class="grow"><div class="name">${esc(current.name)}</div><div class="counts">${esc(current.counts)}</div></div>
      ${iconSet(current)}
    </div>
    ${thumbs(current.items, current.id)}
  </article>` : "";
  const list = recent.length ? `<div class="sec"><h2>Recent playlists</h2><div class="note">Keeps the last 12</div></div>
    <div class="list">${recent.map((playlist) => `<div class="lrow">
      <div class="grow"><div class="lname">${esc(playlist.name)}</div><div class="lmeta">${esc(playlist.counts)} · ${esc(shortDate(playlist.createdAt))}</div></div>
      ${iconSet(playlist)}
    </div>`).join("")}</div>` : "";
  return `<div class="main">${banner}${upload}${card}${list}</div>`;
}

function sheetDirty(sheet) {
  const name = sheet.name.trim();
  return name !== sheet.baseName || sheet.track !== sheet.baseTrack;
}

function sheetHtml() {
  const sheet = state.sheet;
  if (!sheet || state.view !== "home") return "";
  const dirty = sheetDirty(sheet);
  const counts = countsText(countsOf(sheet.items));
  return `<button type="button" class="overlay" data-action="close-sheet" aria-label="Close editor"></button>
    <section class="sheet" role="dialog" aria-labelledby="sheet-title">
      <div class="grab"></div>
      <button type="button" class="sheet-x" data-action="close-sheet" aria-label="Close">${icon.close}</button>
      <div class="stitle">Edit playlist</div>
      <div class="sname" id="sheet-title">${esc(sheet.name)}</div>
      <div class="counts">${esc(counts)}</div>
      ${thumbs(sheet.items, `edit-${sheet.id}`)}
      <div class="pair">
        <button type="button" class="btn" data-action="add-song">ADD SONG</button>
        <button type="button" class="btn" data-action="rename">RENAME</button>
      </div>
      <button type="button" class="save ${dirty ? "on" : "off"}" data-action="save" ${dirty ? "" : "disabled"}>SAVE</button>
    </section>`;
}

function songsView() {
  const q = state.query.trim().toLowerCase();
  const songs = state.songs.filter((song) => !q || String(song.track).includes(q) || song.title.toLowerCase().includes(q));
  const rows = state.songsError
    ? `<p class="help">${esc(state.songsError)}</p>`
    : songs.length
      ? songs.map((song) => {
        const selected = state.pick?.track === song.track;
        const title = song.title.replace(/^\d+\.\s*/, "");
        return `<button type="button" class="srow${selected ? " sel" : ""}" data-action="pick" data-track="${song.track}">
          <span class="snum">${song.track}</span><span class="stext">${esc(title)}</span>
          ${selected ? `<span class="check">${icon.check}</span>` : ""}
        </button>`;
      }).join("")
      : `<p class="help">No songs match.</p>`;
  const current = state.sheet ? songOf(state.sheet.items) : null;
  const same = state.pick && current && state.pick.track === current.track;
  let note = "The song will be first in the playlist.";
  if (state.pick && current && !same) note = `This replaces “${current.label}”. The song will be first in the playlist.`;
  if (same) note = "This song is already first in the playlist.";
  const chosen = state.pick ? `<div class="chosen">
      <div class="thumb"><img src="/api/covers/${state.pick.track}" alt=""></div>
      <div><div class="ctitle">${esc(state.pick.title)}</div><div class="cmeta">Length ${esc(state.pick.length)}</div></div>
    </div>
    <div class="callout">${esc(note)}</div>` : "";
  return `<div class="main screen" dir="${state.songsRtl ? "rtl" : "ltr"}">
    <h1>Add Song</h1>
    <p class="sub">Sing Out Joyfully to Jehovah</p>
    <label class="search"><span class="visually-hidden">Search songs</span>${icon.search}
      <input id="song-search" type="search" placeholder="Search by number or title" value="${esc(state.query)}" autocomplete="off" />
    </label>
    <div class="slist" role="listbox">${rows}</div>
    ${chosen}
    <button type="button" class="save use-song ${state.pick && !same ? "on" : "off"}" data-action="use-song" ${state.pick && !same ? "" : "disabled"}>ADD SONG</button>
  </div>`;
}

function settingsView() {
  const settings = state.settings || { language: "E", pinEnabled: false, hasPin: false };
  const options = state.languages.map((language) =>
    `<option value="${esc(language.code)}" ${language.code === settings.language ? "selected" : ""}>${esc(languageLabel(language))}</option>`,
  ).join("");
  const pinOn = settings.pinEnabled;
  const radios = ["system", "light", "dark"].map((value) => {
    const label = value[0].toUpperCase() + value.slice(1);
    return `<label class="choice"><input type="radio" name="theme" value="${value}" ${state.theme === value ? "checked" : ""} /> ${label}</label>`;
  }).join("");
  return `<div class="main screen">
    <h1>Settings</h1>
    <div class="grp"><div class="gh">Song language</div>
      <div class="sbox"><label class="setrow"><span>Language</span>
        <select class="choice-select" id="language" aria-label="Song language">${options}</select>
      </label></div>
      <p class="help">Song titles and length follow this language. The cover art stays the same.</p>
    </div>
    <div class="grp"><div class="gh">Login</div>
      <div class="sbox">
        <div class="setrow"><span>Login with PIN</span>
          <button type="button" class="toggle" role="switch" aria-checked="${pinOn ? "true" : "false"}" data-action="pin-toggle" aria-label="Login with PIN"></button>
        </div>
        <button type="button" class="setrow ${pinOn ? "" : "disabled"}" data-action="set-pin" ${pinOn ? "" : "disabled"}>
          <span>Set PIN</span><span class="chev" aria-hidden="true">›</span>
        </button>
      </div>
      <p class="help">${pinOn ? "A 4-digit PIN is required before the playlists are shown." : "Turn on Login with PIN to set a 4-digit PIN."}</p>
    </div>
    <div class="grp"><div class="gh">Dark mode</div>
      <div class="sbox choices">${radios}</div>
      <p class="help">System follows this device's light or dark setting.</p>
    </div>
    <p class="settings-credit">Made by futuristicvlad</p>
  </div>`;
}

function pinView() {
  const login = state.pinMode === "login" || needsLogin();
  const titles = {
    login: "Enter PIN",
    enable: state.pinStage === "confirm" ? "Confirm PIN" : "Enter a 4-digit PIN",
    change: state.pinStage === "current" ? "Enter your current PIN" : state.pinStage === "confirm" ? "Confirm PIN" : "Enter a new PIN",
    disable: "Enter your PIN to turn login off",
  };
  const mode = login && state.pinMode !== "disable" && state.pinMode !== "change" && state.pinMode !== "enable" ? "login" : state.pinMode;
  const title = titles[mode] || titles.login;
  const sub = mode === "enable" && state.pinStage === "enter" ? "You’ll confirm it on the next screen." : "";
  const dots = [0, 1, 2, 3].map((index) => `<div class="dot${index < state.pin.length ? " f" : ""}"></div>`).join("");
  const key = (digit) => `<button type="button" class="key" data-action="digit" data-digit="${digit}">${digit}</button>`;
  return `<div class="pin-screen">
    <div class="prompt">${esc(title)}</div>
    ${sub ? `<p class="pin-sub">${esc(sub)}</p>` : ""}
    <div class="dots" aria-label="${state.pin.length} of 4 digits entered">${dots}</div>
    <p class="pin-error" role="alert">${esc(state.pinError)}</p>
    <div class="keys">
      ${key(1)}${key(2)}${key(3)}${key(4)}${key(5)}${key(6)}${key(7)}${key(8)}${key(9)}
      <span class="key blank"></span>${key(0)}
      <button type="button" class="key del" data-action="digit-del" aria-label="Delete">${icon.del}</button>
    </div>
  </div>`;
}

function dialogHtml() {
  const dialog = state.dialog;
  if (!dialog) return "";
  if (dialog.type === "rename") {
    return `<dialog><form method="dialog" id="rename-form">
      <h2>Rename playlist</h2>
      <input class="field" id="rename-input" name="name" value="${esc(dialog.name)}" maxlength="80" autocomplete="off" />
      <div class="dialog-actions">
        <button type="button" class="quiet" data-action="close-dialog">CANCEL</button>
        <button type="submit" class="primary-btn">DONE</button>
      </div>
    </form></dialog>`;
  }
  return `<dialog>
    <h2>Delete ‘${esc(dialog.name)}’?</h2>
    <p class="dbody">This removes it from JWTransit.</p>
    <div class="dialog-actions">
      <button type="button" class="quiet" data-action="close-dialog">CANCEL</button>
      <button type="button" class="danger-btn" data-action="confirm-delete">DELETE</button>
    </div>
  </dialog>`;
}

function viewerHtml() {
  const viewer = state.viewer;
  if (!viewer) return "";
  return `<div class="viewer" role="dialog" aria-modal="true" aria-labelledby="viewer-title">
    <button type="button" class="viewer-backdrop" data-action="close-viewer" aria-label="Close"></button>
    <div class="viewer-window">
      <button type="button" class="viewer-close" data-action="close-viewer" aria-label="Close">${icon.close}</button>
      <p id="viewer-title" class="visually-hidden">${esc(viewer.label)}</p>
      <div class="viewer-stage">
        <p class="viewer-loading">Loading…</p>
        <img class="viewer-photo" alt="${esc(viewer.label)}" src="${esc(viewer.src)}" />
      </div>
    </div>
  </div>`;
}

function bindViewer() {
  const img = document.querySelector(".viewer-photo");
  if (!img) return;
  const ready = () => {
    img.classList.add("ready");
    document.querySelector(".viewer-loading")?.remove();
  };
  const failed = () => {
    const note = document.querySelector(".viewer-loading");
    if (note) note.textContent = "The image could not be loaded.";
  };
  img.addEventListener("load", ready);
  img.addEventListener("error", failed);
  if (img.complete && img.naturalWidth) ready();
  document.querySelector(".viewer-close")?.focus();
}

function openViewer(button) {
  const src = button.dataset.full;
  if (!src) return;
  state.viewerReturn = button.dataset.return || button.id;
  state.viewer = { src, label: button.dataset.label || "Image" };
  render();
}

function closeViewer() {
  const back = state.viewerReturn;
  state.viewer = null;
  state.viewerReturn = "";
  render();
  if (back) document.getElementById(back)?.focus();
}

function render() {
  applyTheme();
  const login = needsLogin();
  let body = "";
  if (login || state.view === "pin") body = pinView();
  else if (state.view === "settings") body = settingsView();
  else if (state.view === "songs") body = songsView();
  else body = home() + sheetHtml();
  app.innerHTML = header() + body + (login ? "" : dialogHtml() + viewerHtml());
  document.body.classList.toggle("viewer-open", Boolean(state.viewer) && !login);
  bindViewer();
  const dialog = app.querySelector("dialog");
  if (dialog) {
    dialog.showModal();
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      state.dialog = null;
      render();
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        state.dialog = null;
        render();
      }
    });
    dialog.querySelector("#rename-input")?.focus();
  }
}

async function boot() {
  applyTheme();
  try {
    const status = await api("/api/auth/status");
    state.auth = { pinRequired: status.pinRequired, authenticated: status.authenticated };
    if (status.settings) state.settings = status.settings;
  } catch (error) {
    state.error = error.message;
  }
  state.booted = true;
  render();
  if (!needsLogin()) await refresh();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
}

async function refresh() {
  const [lists, settings, languages] = await Promise.all([
    api("/api/playlists"),
    api("/api/settings"),
    state.languages.length ? { languages: state.languages } : api("/api/languages"),
  ]);
  state.playlists = lists.playlists;
  state.settings = settings;
  state.languages = languages.languages;
  render();
}

async function uploadFile(file) {
  if (!file || state.busy) return;
  state.busy = true;
  state.error = "";
  render();
  try {
    const body = new FormData();
    body.append("file", file, file.name);
    await api("/api/playlists", { method: "POST", body });
    say("Playlist uploaded.");
    state.busy = false;
    await refresh();
  } catch (error) {
    state.error = error.message;
    state.busy = false;
    render();
  }
}

function openEdit(id) {
  const playlist = state.playlists.find((item) => item.id === id);
  if (!playlist) return;
  const song = songOf(playlist.items);
  state.sheet = {
    id: playlist.id,
    baseName: playlist.name,
    name: playlist.name,
    baseTrack: song?.track ?? null,
    track: song?.track ?? null,
    items: playlist.items.map((item) => ({ ...item })),
  };
  state.view = "home";
  render();
}

async function saveSheet() {
  const sheet = state.sheet;
  if (!sheet || !sheetDirty(sheet)) return;
  state.busy = true;
  const body = {};
  if (sheet.name.trim() !== sheet.baseName) body.name = sheet.name.trim();
  if (sheet.track !== sheet.baseTrack) body.track = sheet.track;
  try {
    await api(`/api/playlists/${sheet.id}`, { method: "POST", body });
    state.busy = false;
    state.sheet = null;
    say("Playlist saved.");
    await refresh();
  } catch (error) {
    state.error = error.message;
    state.busy = false;
    render();
  }
}

async function openSongs() {
  state.view = "songs";
  state.query = "";
  state.pick = null;
  state.songsError = "";
  render();
  try {
    const data = await api("/api/songs");
    state.songs = data.songs;
    state.songsRtl = Boolean(data.rtl);
  } catch (error) {
    state.songsError = error.message;
  }
  render();
  document.querySelector("#song-search")?.focus();
}

function useSong() {
  const song = state.pick;
  const sheet = state.sheet;
  if (!song || !sheet) return;
  const next = {
    id: "draft-song",
    label: song.title,
    kind: "video",
    track: song.track,
    thumbUrl: `/api/covers/${song.track}`,
    fullUrl: `/api/covers/${song.track}`,
  };
  const index = sheet.items.findIndex((item) => item.track != null);
  if (index >= 0) sheet.items[index] = { ...sheet.items[index], ...next };
  else sheet.items.unshift(next);
  sheet.track = song.track;
  state.view = "home";
  state.pick = null;
  render();
}

async function confirmDelete() {
  const dialog = state.dialog;
  if (!dialog) return;
  try {
    await api(`/api/playlists/${dialog.id}`, { method: "DELETE" });
    if (state.sheet?.id === dialog.id) state.sheet = null;
    state.dialog = null;
    say("Playlist deleted.");
    await refresh();
  } catch (error) {
    state.dialog = null;
    state.error = error.message;
    render();
  }
}

function pressDigit(digit) {
  if (state.pin.length >= 4 || state.busy) return;
  state.pin += digit;
  state.pinError = "";
  if (state.pin.length === 4) {
    render();
    finishPin();
    return;
  }
  render();
}

async function finishPin() {
  const pin = state.pin;
  const mode = needsLogin() ? "login" : state.pinMode;
  if (mode === "login") {
    state.busy = true;
    try {
      const result = await api("/api/auth/login", { method: "POST", body: { pin } });
      state.auth = { pinRequired: true, authenticated: true };
      state.settings = result.settings;
      state.pin = "";
      state.view = "home";
      state.busy = false;
      say("Signed in.");
      await refresh();
    } catch (error) {
      state.pin = "";
      state.pinError = error.retryAfter ? `${error.message}` : error.message;
      state.busy = false;
      render();
    }
    return;
  }
  if (mode === "disable") {
    try {
      state.settings = await api("/api/pin", { method: "POST", body: { action: "disable", current: pin } });
      state.auth = { pinRequired: false, authenticated: true };
      state.pin = "";
      state.view = "settings";
      say("PIN login is off.");
      render();
    } catch (error) {
      state.pin = "";
      state.pinError = error.message;
      render();
    }
    return;
  }
  if (mode === "change" && state.pinStage === "current") {
    state.pinCurrent = pin;
    state.pin = "";
    state.pinStage = "enter";
    render();
    return;
  }
  if (state.pinStage === "enter") {
    state.pinFirst = pin;
    state.pin = "";
    state.pinStage = "confirm";
    render();
    return;
  }
  if (pin !== state.pinFirst) {
    state.pin = "";
    state.pinFirst = "";
    state.pinStage = "enter";
    state.pinError = "Those PINs don’t match. Try again.";
    render();
    return;
  }
  try {
    const body = mode === "change"
      ? { action: "change", current: state.pinCurrent, pin }
      : { action: "enable", pin };
    state.settings = await api("/api/pin", { method: "POST", body });
    state.auth = { pinRequired: true, authenticated: true };
    state.pin = "";
    state.pinFirst = "";
    state.view = "settings";
    say("PIN saved.");
    render();
  } catch (error) {
    state.pin = "";
    state.pinFirst = "";
    state.pinStage = mode === "change" ? "current" : "enter";
    state.pinError = error.message;
    render();
  }
}

function wire() {
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (state.theme === "system") render();
  });

  document.addEventListener("click", async (event) => {
    const target = event.target.closest("[data-action]");
    if (!target) return;
    const action = target.dataset.action;
    if (action === "upload") document.querySelector("#file")?.click();
    if (action === "settings") {
      if (needsLogin()) return;
      state.view = state.view === "settings" ? "home" : "settings";
      state.error = "";
      if (state.view === "settings" && !state.languages.length) {
        try { state.languages = (await api("/api/languages")).languages; } catch (error) { state.error = error.message; }
      }
      render();
    }
    if (action === "back") {
      if (state.view === "songs") state.view = "home";
      else if (state.view === "pin") state.view = "settings";
      else state.view = "home";
      state.pin = "";
      state.pinError = "";
      render();
    }
    if (action === "edit") openEdit(target.dataset.id);
    if (action === "delete") {
      const playlist = state.playlists.find((item) => item.id === target.dataset.id);
      if (playlist) state.dialog = { type: "delete", id: playlist.id, name: playlist.name };
      render();
    }
    if (action === "close-dialog") {
      state.dialog = null;
      render();
    }
    if (action === "confirm-delete") confirmDelete();
    if (action === "close-sheet") {
      state.sheet = null;
      render();
    }
    if (action === "add-song") openSongs();
    if (action === "rename" && state.sheet) {
      state.dialog = { type: "rename", name: state.sheet.name };
      render();
    }
    if (action === "save") saveSheet();
    if (action === "pick") {
      state.pick = state.songs.find((song) => song.track === Number(target.dataset.track)) || null;
      render();
    }
    if (action === "use-song") useSong();
    if (action === "pin-toggle") {
      const on = state.settings?.pinEnabled;
      if (on) {
        state.pinMode = "disable";
        state.pinStage = "enter";
        state.pin = "";
        state.pinError = "";
        state.view = "pin";
      } else {
        state.pinMode = "enable";
        state.pinStage = "enter";
        state.pin = "";
        state.pinFirst = "";
        state.pinError = "";
        state.view = "pin";
      }
      render();
    }
    if (action === "set-pin" && state.settings?.pinEnabled) {
      state.pinMode = state.settings.hasPin ? "change" : "enable";
      state.pinStage = state.settings.hasPin ? "current" : "enter";
      state.pin = "";
      state.pinError = "";
      state.view = "pin";
      render();
    }
    if (action === "view-image") {
      event.preventDefault();
      openViewer(target);
    }
    if (action === "close-viewer") closeViewer();
    if (action === "digit") pressDigit(target.dataset.digit);
    if (action === "digit-del") {
      state.pin = state.pin.slice(0, -1);
      render();
    }
  });

  document.addEventListener("change", async (event) => {
    const target = event.target;
    if (target?.id === "file") {
      const file = target.files?.[0];
      target.value = "";
      uploadFile(file);
    }
    if (target?.id === "language") {
      try {
        state.settings = await api("/api/settings", { method: "PUT", body: { language: target.value } });
        state.songs = [];
        say(`Song language set to ${state.settings.languageName}.`);
      } catch (error) {
        state.error = error.message;
      }
      render();
    }
    if (target?.name === "theme") saveTheme(target.value);
  });

  document.addEventListener("input", (event) => {
    if (event.target?.id === "song-search") {
      state.query = event.target.value;
      const list = document.querySelector(".slist");
      const keep = list ? list.scrollTop : 0;
      const caret = event.target.selectionStart;
      render();
      const search = document.querySelector("#song-search");
      if (search) {
        search.focus();
        search.setSelectionRange(caret, caret);
      }
      const next = document.querySelector(".slist");
      if (next) next.scrollTop = keep;
    }
  });

  document.addEventListener("submit", (event) => {
    if (event.target?.id !== "rename-form") return;
    event.preventDefault();
    const name = document.querySelector("#rename-input")?.value.trim();
    if (!name) return;
    if (state.sheet) state.sheet.name = name.replace(/\.jwlplaylist$/i, "");
    state.dialog = null;
    render();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (state.viewer) {
        closeViewer();
        return;
      }
      if (state.dialog) state.dialog = null;
      else if (state.sheet && state.view === "home") state.sheet = null;
      else if (state.view !== "home" && !needsLogin()) state.view = "home";
      render();
      return;
    }
    const typing = event.target && (event.target.matches("input, textarea, select"));
    if (typing) return;
    if ((needsLogin() || state.view === "pin") && /^\d$/.test(event.key)) pressDigit(event.key);
    if ((needsLogin() || state.view === "pin") && event.key === "Backspace") {
      state.pin = state.pin.slice(0, -1);
      render();
    }
  });

  document.addEventListener("dragover", (event) => {
    if ([...event.dataTransfer?.items || []].some((item) => item.kind === "file")) event.preventDefault();
  });
  document.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (!file || needsLogin() || state.view !== "home") return;
    event.preventDefault();
    uploadFile(file);
  });
}

wire();
boot();
