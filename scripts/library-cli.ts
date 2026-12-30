/**
 * Check the approved player library.
 *   npm run library                         list players and what names they'll be matched by
 *   npm run library -- --init               write players.json from the image files (keeps existing entries)
 *   npm run library -- --fetch "Ben Youngs" "Owen Farrell"
 *                                           add freely licensed Wikipedia photos for these players
 *   npm run library -- --add "Ben Youngs" photo.jpg
 *   npm run library -- --add "Ben Youngs" my-tiktok.mp4 --at 0:12
 *                                           use your own photo, screenshot or a still from a video
 */
import fs from "node:fs";
import path from "node:path";
import { libraryPath, loadConfig, writeJson } from "./lib/config";
import { loadLibrary } from "./lib/library";
import { addOwnPhoto, fetchMissingPhotos } from "./lib/photos";

const fail = (e: unknown) => {
  console.error(`\n✗ ${(e as Error).message ?? e}`);
  process.exit(1);
};
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);

const cfg = loadConfig();
const dir = libraryPath(cfg);
const fetchAt = process.argv.indexOf("--fetch");
if (fetchAt >= 0) {
  const names = process.argv.slice(fetchAt + 1).filter((a) => !a.startsWith("--"));
  if (!names.length) throw new Error('Usage: npm run library -- --fetch "Player Name" ["Another Player"]');
  await fetchMissingPhotos(cfg, names);
}
const addAt = process.argv.indexOf("--add");
if (addAt >= 0) {
  const [name, file] = process.argv.slice(addAt + 1, addAt + 3);
  if (!name || !file || file.startsWith("--")) throw new Error('Usage: npm run library -- --add "Player Name" <photo or video> [--at 0:12]');
  const atIdx = process.argv.indexOf("--at");
  addOwnPhoto(cfg, name, file, atIdx >= 0 ? process.argv[atIdx + 1] : undefined);
}
const players = loadLibrary(cfg);
if (process.argv.includes("--init")) {
  const old = fs.existsSync(path.join(dir, "players.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "players.json"), "utf8")) : { players: [] };
  const creditOf = (image: string) => old.players.find((p: { image: string }) => p.image === image)?.credit;
  const file = path.join(dir, "players.json");
  writeJson(file, {
    players: players.map((p) => ({ id: p.id, name: p.name, aliases: p.aliases, subtitle: p.subtitle, image: p.image, credit: creditOf(p.image) })),
  });
  console.log(`Wrote ${file} with ${players.length} players. Add aliases (nicknames) and subtitles there.`);
} else {
  console.log(`${players.length} approved players in ${dir}\n`);
  for (const p of players) {
    console.log(`  ${p.name.padEnd(28)} ${p.image.padEnd(32)} ${p.aliases.length ? "aka " + p.aliases.join(", ") : ""}`);
  }
  const ids = players.map((p) => p.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length) console.log(`\n⚠ Duplicate ids: ${[...new Set(dupes)].join(", ")}`);
  if (!fs.existsSync(dir)) console.log(`\n⚠ ${dir} does not exist — create it and add photos.`);
}
