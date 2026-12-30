import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { libraryPath, slugify, writeJson, type SeriesConfig } from "./config";

/**
 * Finds photos for players who aren't in the library yet, from Wikipedia.
 *
 * Only freely licensed images (Creative Commons BY / BY-SA, CC0, public domain) hosted on
 * Wikimedia Commons are used. Each one is saved into the library with its author and
 * licence, and every episode gets a photo-credits.txt to paste into the video description,
 * which those licences require.
 */

const API = "https://en.wikipedia.org/w/api.php";
const UA = "WinnerStaysOnEditor/1.0 (automated rugby video editor)";
const FREE_LICENCE = /^(cc[ -]by(-sa)?[ -]?\d|cc0|public domain|pd\b)/i;

export type PhotoCredit = {
  author: string;
  licence: string;
  licenceUrl: string | null;
  source: string;
};

type ManifestEntry = {
  id?: string;
  name: string;
  aliases?: string[];
  subtitle?: string | null;
  image: string;
  credit?: PhotoCredit;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const stripHtml = (s: string) =>
  s
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GET with a polite pace, retrying when Wikipedia asks us to slow down. */
const get = async (url: string) => {
  for (let attempt = 0; ; attempt++) {
    await sleep(300);
    const res = await fetch(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA }, signal: AbortSignal.timeout(30_000) });
    if (res.ok) return res;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const wait = Number(res.headers.get("retry-after")) || 5 * (attempt + 1);
      await sleep(Math.min(wait, 30) * 1000);
      continue;
    }
    throw new Error(res.status === 429 ? "Wikipedia is busy (too many requests), try again in a few minutes" : `Wikipedia returned ${res.status}`);
  }
};

const api = async (params: Record<string, string>) => {
  const url = `${API}?${new URLSearchParams({ format: "json", formatversion: "2", maxlag: "5", ...params })}`;
  return (await (await get(url)).json()) as any;
};

/** The Wikipedia article about this rugby player, if there's a convincing match. */
const findArticle = async (name: string): Promise<string | null> => {
  const want = norm(name).split(" ");
  const first = want[0];
  const last = want[want.length - 1];
  for (const q of [`${name} rugby`, name]) {
    const data = await api({ action: "query", list: "search", srsearch: q, srlimit: "8" });
    for (const hit of data.query?.search ?? []) {
      const title: string = hit.title;
      const t = norm(title).split(" ");
      const snippet = norm(stripHtml(hit.snippet ?? ""));
      // Same surname and first name (or initial), and the article is about rugby.
      if (t[t.length - 1] !== last) continue;
      if (!(t[0] === first || (first.length > 1 && t[0][0] === first[0] && t.length === 2))) continue;
      if (!/rugby/.test(snippet) && !/rugby/i.test(title)) continue;
      return title;
    }
  }
  return null;
};

type Found = { thumbUrl: string; fullUrl: string; credit: PhotoCredit; title: string };

const findPhoto = async (name: string): Promise<Found | null> => {
  const title = await findArticle(name);
  if (!title) return null;
  // pilicense=free: only images Wikipedia marks as freely licensed.
  const page = await api({ action: "query", titles: title, prop: "pageimages", piprop: "name", pilicense: "free", redirects: "1" });
  const file: string | undefined = page.query?.pages?.[0]?.pageimage;
  if (!file) return null;
  const info = await api({
    action: "query",
    titles: `File:${file}`,
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: "900",
  });
  const p = info.query?.pages?.[0];
  const ii = p?.imageinfo?.[0];
  // Hosted on Commons ("shared"), not a local non-free upload.
  if (!ii || p.imagerepository !== "shared") return null;
  const meta = ii.extmetadata ?? {};
  const licence = stripHtml(meta.LicenseShortName?.value ?? "");
  if (!FREE_LICENCE.test(licence)) return null;
  return {
    title,
    thumbUrl: ii.thumburl ?? ii.url,
    fullUrl: ii.url,
    credit: {
      author: stripHtml(meta.Artist?.value ?? "") || "Unknown author",
      licence,
      licenceUrl: meta.LicenseUrl?.value ?? null,
      source: ii.descriptionshorturl ?? ii.descriptionurl,
    },
  };
};

const readManifest = (dir: string): { players: ManifestEntry[] } => {
  const f = path.join(dir, "players.json");
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : { players: [] };
};

/** Download photos for the given names. Returns the names that got one. */
export const fetchMissingPhotos = async (cfg: SeriesConfig, names: string[]): Promise<string[]> => {
  const dir = libraryPath(cfg);
  fs.mkdirSync(dir, { recursive: true });
  const manifest = readManifest(dir);
  const added: string[] = [];
  for (const name of [...new Set(names)]) {
    // Never replace a photo the player already has (e.g. one you added yourself).
    const have = readManifest(dir).players.find((p) => norm(p.name) === norm(name) && fs.existsSync(path.join(dir, p.image)));
    if (have || fs.existsSync(path.join(dir, `${slugify(name)}.jpg`))) {
      console.log(`  • ${name}: already has a photo, skipped`);
      continue;
    }
    try {
      const found = await findPhoto(name);
      if (!found) {
        console.log(`  ✗ ${name}: no freely licensed photo on Wikipedia`);
        continue;
      }
      // The resized copy is plenty for a card; fall back to the original if it can't be fetched.
      const res = await get(found.thumbUrl).catch(() => get(found.fullUrl));
      const ext = (path.extname(new URL(found.thumbUrl).pathname).toLowerCase().match(/\.(jpe?g|png|webp)$/) ?? [".jpg"])[0];
      const image = `${slugify(name)}${ext === ".jpeg" ? ".jpg" : ext}`;
      fs.writeFileSync(path.join(dir, image), Buffer.from(await res.arrayBuffer()));
      const fresh = readManifest(dir);
      manifest.players = fresh.players.filter((p) => norm(p.name) !== norm(name));
      manifest.players.push({ name, image, credit: found.credit });
      added.push(name);
      writeJson(path.join(dir, "players.json"), manifest);
      console.log(`  ✓ ${name}: ${found.credit.licence}, ${found.credit.author} (from "${found.title}")`);
    } catch (err) {
      console.log(`  ✗ ${name}: ${(err as Error).message}`);
    }
  }
  return added;
};

/** Credit lines for the photos an episode uses, for the video description. */
export const creditsText = (cfg: SeriesConfig, imageFiles: string[]): string | null => {
  const manifest = readManifest(libraryPath(cfg));
  const lines = manifest.players
    .filter((p) => p.credit && imageFiles.includes(p.image))
    .map((p) => `${p.name}: photo by ${p.credit!.author}, ${p.credit!.licence}, via Wikimedia Commons (${p.credit!.source})`);
  return lines.length ? `Photo credits\n${lines.join("\n")}\n` : null;
};

const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv)$/i;

/** "12.5", "0:12" or "1:02.5" → seconds. */
const parseTime = (t: string) => t.split(":").reduce((acc, part) => acc * 60 + Number(part), 0);

/**
 * Add your own photo of a player: an image, a screenshot, or a still taken from a video
 * (e.g. one of your TikToks) at a given time. Replaces any photo they already had.
 */
export const addOwnPhoto = (cfg: SeriesConfig, name: string, file: string, at?: string) => {
  if (!fs.existsSync(file)) throw new Error(`Can't find ${file}`);
  const dir = libraryPath(cfg);
  fs.mkdirSync(dir, { recursive: true });
  const manifest = readManifest(dir);
  const image = `${slugify(name)}.jpg`;
  const out = path.join(dir, image);
  const tmp = path.join(dir, `.${image}.part.jpg`);
  const isVideo = VIDEO_EXT.test(file);
  const args = ["-y", "-v", "error"];
  if (isVideo) args.push("-ss", String(at ? parseTime(at) : 1));
  // Scale down big images, keep the colours right, write a good-quality JPEG.
  args.push("-i", file, "-frames:v", "1", "-vf", "scale='min(1200,iw)':-2", "-q:v", "2", tmp);
  let r = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (r.status !== 0 && process.platform === "darwin" && !isVideo) {
    // HEIC and other formats ffmpeg can't read: let macOS convert them.
    r = spawnSync("sips", ["-s", "format", "jpeg", "-Z", "1200", file, "--out", tmp], { stdio: "ignore" });
  }
  if (r.status !== 0 || !fs.existsSync(tmp)) throw new Error(`Couldn't read a picture from ${file}`);
  // Remove the player's old photo (e.g. one downloaded from Wikipedia).
  for (const p of manifest.players.filter((p) => norm(p.name) === norm(name))) {
    if (p.image !== image) fs.rmSync(path.join(dir, p.image), { force: true });
  }
  for (const f of fs.readdirSync(dir)) {
    if (f !== image && !f.startsWith(".") && norm(path.basename(f, path.extname(f))) === norm(name)) fs.rmSync(path.join(dir, f), { force: true });
  }
  fs.renameSync(tmp, out);
  const old = manifest.players.find((p) => norm(p.name) === norm(name));
  manifest.players = manifest.players.filter((p) => norm(p.name) !== norm(name));
  manifest.players.push({ ...(old ?? {}), name, image, credit: undefined });
  writeJson(path.join(dir, "players.json"), manifest);
  console.log(`  ✓ ${name}: saved library/players/${image}${isVideo ? ` (still at ${at ?? "0:01"})` : ""}`);
};
