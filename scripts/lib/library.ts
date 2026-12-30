import fs from "node:fs";
import path from "node:path";
import { PUBLIC_DIR, slugify, type SeriesConfig, libraryPath } from "./config";
import type { PlayerRef } from "../../src/types";

/**
 * The approved player image library.
 *
 *   library/players/
 *     players.json          ← optional manifest (names, aliases, subtitles)
 *     jonny-wilkinson.jpg   ← any image dropped in here is picked up automatically
 *
 * Only images in this folder are ever used. Missing players can be filled in automatically
 * with freely licensed Wikipedia photos (see photos.ts; turn off with photos.fetchMissing).
 */

export type LibraryPlayer = {
  id: string;
  name: string;
  aliases: string[];
  subtitle: string | null;
  image: string; // file name inside the library folder
};

type Manifest = {
  players: { id?: string; name: string; aliases?: string[]; subtitle?: string | null; image: string }[];
};

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);

const titleCase = (s: string) =>
  s
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());

export const loadLibrary = (cfg: SeriesConfig): LibraryPlayer[] => {
  const dir = libraryPath(cfg);
  if (!fs.existsSync(dir)) return [];
  const manifestPath = path.join(dir, "players.json");
  const manifest: Manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    : { players: [] };

  const players: LibraryPlayer[] = [];
  const usedImages = new Set<string>();
  for (const p of manifest.players) {
    if (!fs.existsSync(path.join(dir, p.image))) {
      console.warn(`⚠ Library: ${p.name} → image "${p.image}" not found, skipping`);
      continue;
    }
    usedImages.add(p.image);
    players.push({
      id: p.id ?? slugify(p.name),
      name: p.name,
      aliases: p.aliases ?? [],
      subtitle: p.subtitle ?? null,
      image: p.image,
    });
  }
  // Auto-discover images that aren't in the manifest: "Jonny Wilkinson.jpg" → Jonny Wilkinson.
  for (const file of fs.readdirSync(dir).sort()) {
    if (!IMAGE_EXT.has(path.extname(file).toLowerCase()) || usedImages.has(file)) continue;
    const name = titleCase(path.basename(file, path.extname(file)));
    players.push({ id: slugify(name), name, aliases: [], subtitle: null, image: file });
  }
  return players;
};

/** Mirror the library into public/library so Remotion can serve the images. */
export const syncLibraryToPublic = (cfg: SeriesConfig, players: LibraryPlayer[]) => {
  const src = libraryPath(cfg);
  const dest = path.join(PUBLIC_DIR, "library");
  fs.mkdirSync(dest, { recursive: true });
  for (const p of players) {
    const from = path.join(src, p.image);
    const to = path.join(dest, p.image);
    if (fs.existsSync(to) && fs.statSync(to).mtimeMs >= fs.statSync(from).mtimeMs) continue;
    fs.copyFileSync(from, to);
  }
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Find a library player by id, full name, alias, or (unique) surname. */
export const matchPlayer = (players: LibraryPlayer[], id: string | null, spoken: string): LibraryPlayer | null => {
  if (id) {
    const byId = players.find((p) => p.id === id);
    if (byId) return byId;
  }
  const n = norm(spoken);
  if (!n) return null;
  const exact = players.find((p) => norm(p.name) === n || p.aliases.some((a) => norm(a) === n));
  if (exact) return exact;
  const parts = n.split(" ");
  const surname = parts.pop()!;
  // Surname-only match, but a spoken first name must agree (Conrad Smith is not Aaron Smith).
  const first = parts[0];
  const bySurname = players.filter((p) => {
    const pp = norm(p.name).split(" ");
    if (pp[pp.length - 1] !== surname) return false;
    return !first || pp.length < 2 || pp[0] === first || (first.length === 1 && pp[0][0] === first);
  });
  return bySurname.length === 1 ? bySurname[0] : null;
};

export const toPlayerRef = (lib: LibraryPlayer | null, spoken: string): PlayerRef =>
  lib
    ? { id: lib.id, name: lib.name, subtitle: lib.subtitle, image: `library/${lib.image}` }
    : { id: null, name: /[A-Z]/.test(spoken) ? spoken.trim() : titleCase(spoken), subtitle: null, image: null };

/** Searchable name tokens (surnames, aliases) used to snap times to the spoken name. */
export const nameTokens = (p: { name: string; aliases?: string[] }) => {
  const tokens = new Set<string>();
  for (const n of [p.name, ...(p.aliases ?? [])]) {
    const parts = norm(n).split(" ").filter((w) => w.length > 2);
    if (parts.length) tokens.add(parts[parts.length - 1]);
    if (parts.length === 1) tokens.add(parts[0]);
  }
  return [...tokens];
};
