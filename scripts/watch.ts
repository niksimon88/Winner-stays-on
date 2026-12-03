/**
 * Hands-free mode: drop raw interviews into inbox/ and they're edited automatically.
 *   npm run watch
 * Finished sources move to inbox/done/, failures to inbox/failed/ (with a .log).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./lib/config";
import { processInterview } from "./process";

const INBOX = path.join(ROOT, "inbox");
const VIDEO = /\.(mp4|mov|m4v|mkv|webm)$/i;
for (const d of ["done", "failed"]) fs.mkdirSync(path.join(INBOX, d), { recursive: true });

/** A file is ready once its size has stopped changing (still copying otherwise). */
const sizes = new Map<string, number>();
let busy = false;

/** On a Mac: pop up a notification (and open the finished videos). */
const notify = (title: string, message: string, openPath?: string) => {
  if (process.platform !== "darwin") return;
  const esc = (t: string) => t.replace(/["\\]/g, "");
  spawnSync("osascript", ["-e", `display notification "${esc(message)}" with title "${esc(title)}" sound name "Glass"`]);
  if (openPath) spawnSync("open", [openPath]);
};

const tick = async () => {
  if (busy) return;
  for (const f of fs.readdirSync(INBOX)) {
    const full = path.join(INBOX, f);
    if (!VIDEO.test(f) || !fs.statSync(full).isFile()) continue;
    const size = fs.statSync(full).size;
    if (sizes.get(f) !== size) {
      sizes.set(f, size);
      continue;
    }
    busy = true;
    sizes.delete(f);
    try {
      console.log(`\n▶ New interview: ${f}`);
      const outputs = await processInterview({ input: full, review: false, force: false, strict: false });
      fs.renameSync(full, path.join(INBOX, "done", f));
      notify("Winner Stays On", `${f} is ready`, outputs.length ? path.dirname(outputs[0]) : undefined);
      console.log(`\nWaiting for the next interview… drop it into the inbox folder.`);
    } catch (err) {
      console.error(`✗ ${f}: ${err instanceof Error ? err.message : err}`);
      fs.renameSync(full, path.join(INBOX, "failed", f));
      fs.writeFileSync(path.join(INBOX, "failed", f + ".log"), String(err instanceof Error ? err.stack : err));
      notify("Winner Stays On", `${f} failed — see inbox/failed`);
    }
    busy = false;
    return;
  }
};

console.log(`Watching ${path.relative(ROOT, INBOX)}/ for new interviews… (Ctrl+C to stop)`);
setInterval(tick, 5000);
tick();
