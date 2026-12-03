/**
 * Check the approved player library.
 *   npm run library            list players and what names they'll be matched by
 *   npm run library -- --init  write players.json from the image files (keeps existing entries)
 */
import fs from "node:fs";
import path from "node:path";
import { libraryPath, loadConfig, writeJson } from "./lib/config";
import { loadLibrary } from "./lib/library";

const cfg = loadConfig();
const dir = libraryPath(cfg);
const players = loadLibrary(cfg);
if (process.argv.includes("--init")) {
  const file = path.join(dir, "players.json");
  writeJson(file, {
    players: players.map((p) => ({ id: p.id, name: p.name, aliases: p.aliases, subtitle: p.subtitle, image: p.image })),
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
