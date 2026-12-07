/**
 * Hands-free mode: drop raw interviews into inbox/ and they're edited automatically.
 *   npm run watch      (or double-click "Winner Stays On.command")
 *
 * Separate audio: drop the audio file in too. It's paired with the video that has the same name
 * (IMG_8925.MOV + IMG_8925.wav), or — if there's just one video and one audio file — with each other.
 * Finished files move to inbox/done/, failures to inbox/failed/ (with a .log).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./lib/config";
import { AUDIO_EXT } from "./lib/media";
import { processInterview } from "./process";

const INBOX = path.join(ROOT, "inbox");
const VIDEO = /\.(mp4|mov|m4v|mkv|webm)$/i;
/** How long a video waits on its own for a separate audio file to arrive (seconds). */
const LONE_VIDEO_WAIT = 20;
const POLL = 5;
for (const d of ["done", "failed"]) fs.mkdirSync(path.join(INBOX, d), { recursive: true });

/** Files count as ready once their size has stopped changing (otherwise they're still copying). */
const seen = new Map<string, { size: number; stableFor: number }>();
let busy = false;

/** On a Mac: pop up a notification (and open the finished videos). */
const notify = (title: string, message: string, openPath?: string) => {
  if (process.platform !== "darwin") return;
  const esc = (t: string) => t.replace(/["\\]/g, "");
  spawnSync("osascript", ["-e", `display notification "${esc(message)}" with title "${esc(title)}" sound name "Glass"`]);
  if (openPath) spawnSync("open", [openPath]);
};

const base = (f: string) => path.basename(f, path.extname(f)).toLowerCase();
const moveTo = (dir: string, f: string) => fs.renameSync(path.join(INBOX, f), path.join(INBOX, dir, f));

const tick = async () => {
  if (busy) return;
  const files = fs.readdirSync(INBOX).filter((f) => fs.statSync(path.join(INBOX, f)).isFile() && !f.startsWith("."));
  for (const f of files) {
    const size = fs.statSync(path.join(INBOX, f)).size;
    const prev = seen.get(f);
    seen.set(f, { size, stableFor: prev && prev.size === size ? prev.stableFor + POLL : 0 });
  }
  for (const f of seen.keys()) if (!files.includes(f)) seen.delete(f);
  const ready = (f: string) => (seen.get(f)?.stableFor ?? 0) >= POLL;
  const videos = files.filter((f) => VIDEO.test(f));
  const audios = files.filter((f) => AUDIO_EXT.test(f));

  for (const v of videos) {
    if (!ready(v)) continue;
    let audio = audios.find((a) => base(a) === base(v));
    if (!audio && videos.length === 1 && audios.length === 1) audio = audios[0];
    if (audio && !ready(audio)) continue; // still copying
    if (!audio && (seen.get(v)?.stableFor ?? 0) < LONE_VIDEO_WAIT) continue; // give a separate audio file time to arrive

    busy = true;
    try {
      console.log(`\n▶ New interview: ${v}${audio ? ` + separate audio ${audio}` : ""}`);
      const outputs = await processInterview({
        input: path.join(INBOX, v),
        audio: audio ? path.join(INBOX, audio) : undefined,
        review: false,
        force: false,
        strict: false,
      });
      moveTo("done", v);
      if (audio) moveTo("done", audio);
      notify("Winner Stays On", `${v} is ready`, outputs.length ? path.dirname(outputs[0]) : undefined);
      console.log(`\nWaiting for the next interview… drop it into the inbox folder.`);
    } catch (err) {
      console.error(`✗ ${v}: ${err instanceof Error ? err.message : err}`);
      moveTo("failed", v);
      if (audio) moveTo("failed", audio);
      fs.writeFileSync(path.join(INBOX, "failed", v + ".log"), String(err instanceof Error ? err.stack : err));
      notify("Winner Stays On", `${v} failed — see inbox/failed`);
    }
    busy = false;
    return;
  }
};

console.log(`Watching ${path.relative(ROOT, INBOX)}/ for new interviews… (Ctrl+C to stop)`);
setInterval(tick, POLL * 1000);
tick();
