import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// MEPS ids from sircharlo/jwl-backup-merger langs.py. Names from the jw.org
// mediator language list, with Intl.DisplayNames filling codes that list omits.
// Limited to languages in which song 77 is published.
const file = fileURLToPath(new URL("./data/languages.json", import.meta.url));

export const languages = JSON.parse(readFileSync(file, "utf8"));

export function languageByCode(code) {
  return languages.find((language) => language.code === code) || null;
}
