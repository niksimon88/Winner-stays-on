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
    const res = await fetch(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA } });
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
      manifest.players = manifest.players.filter((p) => norm(p.name) !== norm(name));
      manifest.players.push({ name, image, credit: found.credit });
      added.push(name);
      console.log(`  ✓ ${name}: ${found.credit.licence}, ${found.credit.author} (from "${found.title}")`);
    } catch (err) {
      console.log(`  ✗ ${name}: ${(err as Error).message}`);
    }
  }
  if (added.length) writeJson(path.join(dir, "players.json"), manifest);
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
