import { createHash, randomBytes } from "node:crypto";
import { readFile, writeFile, rename } from "node:fs/promises";
import { hashPin, lockoutMs, publicSettings, verifyPin } from "./store.js";

const DAY = 24 * 60 * 60 * 1000;
const SESSION = 30 * DAY;

export function createAuth(store) {
  return {
    async status(token) {
      const settings = await store.getSettings();
      const session = await findSession(store, token);
      return {
        pinRequired: settings.pinEnabled,
        authenticated: !settings.pinEnabled || Boolean(session),
        settings: !settings.pinEnabled || session ? publicSettings(settings) : undefined,
      };
    },

    async login(pin, now = Date.now()) {
      const settings = await store.getSettings();
      if (!settings.pinEnabled) return { ok: true, settings: publicSettings(settings) };
      if (!/^\d{4}$/.test(String(pin ?? ""))) {
        return { ok: false, status: 401, error: "Enter the 4-digit PIN." };
      }
      if (settings.lockedUntil > now) {
        return {
          ok: false,
          status: 429,
          error: "Too many tries. Wait a moment, then try again.",
          retryAfter: Math.ceil((settings.lockedUntil - now) / 1000),
        };
      }
      const match = verifyPin(pin, settings.pinHash);
      if (!match) {
        const fails = settings.fails + 1;
        const wait = lockoutMs(fails);
        await store.updateSettings({
          fails,
          lockedUntil: wait ? now + wait : 0,
        });
        if (wait) {
          return {
            ok: false,
            status: 429,
            error: "Too many tries. Wait a moment, then try again.",
            retryAfter: Math.ceil(wait / 1000),
          };
        }
        return { ok: false, status: 401, error: "Wrong PIN." };
      }
      await store.updateSettings({ fails: 0, lockedUntil: 0 });
      const token = randomBytes(32).toString("hex");
      await saveSession(store, token, now + SESSION);
      return { ok: true, token, settings: publicSettings(await store.getSettings()) };
    },

    async logout(token) {
      if (token) await deleteSession(store, token);
    },

    async require(token) {
      const settings = await store.getSettings();
      if (!settings.pinEnabled) return settings;
      const session = await findSession(store, token);
      if (!session) {
        const error = new Error("Enter the PIN.");
        error.status = 401;
        error.pinRequired = true;
        throw error;
      }
      return settings;
    },

    async changePin(body, now = Date.now()) {
      const settings = await store.getSettings();
      const action = body?.action;
      if (action === "enable") {
        if (settings.pinEnabled) {
          const error = new Error("PIN login is already on. Enter the current PIN to change it.");
          error.status = 400;
          throw error;
        }
        assertPin(body?.pin);
        await store.updateSettings({
          pinEnabled: true,
          pinHash: hashPin(body.pin),
          fails: 0,
          lockedUntil: 0,
        });
        await clearSessions(store);
        const token = randomBytes(32).toString("hex");
        await saveSession(store, token, now + SESSION);
        return { token, settings: publicSettings(await store.getSettings()) };
      }
      if (action === "change") {
        if (!settings.pinHash || !verifyPin(body?.current, settings.pinHash)) {
          const error = new Error("The current PIN is wrong.");
          error.status = 401;
          throw error;
        }
        assertPin(body?.pin);
        await store.updateSettings({
          pinEnabled: true,
          pinHash: hashPin(body.pin),
          fails: 0,
          lockedUntil: 0,
        });
        await clearSessions(store);
        const token = randomBytes(32).toString("hex");
        await saveSession(store, token, now + SESSION);
        return { token, settings: publicSettings(await store.getSettings()) };
      }
      if (action === "disable") {
        if (settings.pinHash && !verifyPin(body?.current, settings.pinHash)) {
          const error = new Error("The current PIN is wrong.");
          error.status = 401;
          throw error;
        }
        await store.updateSettings({ pinEnabled: false, pinHash: null, fails: 0, lockedUntil: 0 });
        await clearSessions(store);
        return { token: null, settings: publicSettings(await store.getSettings()) };
      }
      const error = new Error("Choose whether to set, change, or turn off the PIN.");
      error.status = 400;
      throw error;
    },
  };
}

function assertPin(pin) {
  if (!/^\d{4}$/.test(String(pin ?? ""))) {
    const error = new Error("Use a 4-digit PIN.");
    error.status = 400;
    throw error;
  }
}

function tokenHash(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

async function readSessions(store) {
  try {
    const data = JSON.parse(await readFile(store.sessionsPath, "utf8"));
    return data?.tokens && typeof data.tokens === "object" ? data.tokens : {};
  } catch {
    return {};
  }
}

async function writeSessions(store, tokens) {
  const tmp = `${store.sessionsPath}.tmp`;
  await writeFile(tmp, JSON.stringify({ tokens }));
  await rename(tmp, store.sessionsPath);
}

async function findSession(store, token) {
  if (!token) return null;
  const tokens = await readSessions(store);
  const key = tokenHash(token);
  const expires = Number(tokens[key]) || 0;
  if (expires <= Date.now()) {
    if (tokens[key]) {
      delete tokens[key];
      await writeSessions(store, tokens);
    }
    return null;
  }
  return { expires };
}

async function saveSession(store, token, expires) {
  const tokens = await readSessions(store);
  tokens[tokenHash(token)] = expires;
  await writeSessions(store, tokens);
}

async function deleteSession(store, token) {
  const tokens = await readSessions(store);
  delete tokens[tokenHash(token)];
  await writeSessions(store, tokens);
}

async function clearSessions(store) {
  await writeSessions(store, {});
}
