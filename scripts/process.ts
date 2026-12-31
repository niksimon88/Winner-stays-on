import { spawnSync } from "node:child_process";
/**
 * One command, raw interview in → both finished videos out.
 *
 *   npm run process -- path/to/interview.mp4 [options]
 *
 * Options
 *   --slug <name>          Episode name (default: from the file name)
 *   --audio <file>         A separate audio recording (lapel mic, recorder…) to sync and use instead of the camera sound
 *   --transcript <file>    Use an existing transcript JSON instead of running Whisper
 *   --analysis <file>      Use an existing analysis JSON instead of calling Claude
 *   --review               Stop after building episode.json + review.md (no render)
 *   --only 16x9|9x16       Render one format only
 *   --force                Redo every step even if cached
 *   --strict               Fail if any player has no approved photo
 *
 * Every step caches its result in episodes/<slug>/, so re-running is cheap.
 */
import fs from "node:fs";
import path from "node:path";
import { EPISODES_DIR, PUBLIC_DIR, ROOT, loadConfig, readJson, slugify, writeJson, fmtTime } from "./lib/config";
import { extractWav, linkOrCopy, makeRenderCopy, needsProxy, probe } from "./lib/media";
import { findAudioOffset } from "./lib/sync";
import { loadLibrary, matchPlayer, syncLibraryToPublic } from "./lib/library";
import { creditsText, fetchMissingPhotos } from "./lib/photos";
import { loadTranscript, transcribeWav, transcriptToText, type Transcript } from "./lib/transcribe";
import { AnalysisSchema, analyseTranscript, type Analysis } from "./lib/analyse";
import { findSilences, loudnessProfile, planCuts } from "./lib/pauses";
import { buildRounds, reviewMarkdown } from "./lib/rounds";
import { renderEpisode } from "./lib/render";
import { ensureSfx } from "./make-sfx";
import type { Episode, Layout } from "../src/types";

type Args = {
  input: string;
  slug?: string;
  audio?: string;
  /** Seconds the separate audio started before the camera (skips automatic syncing). */
  audioOffset?: number;
  transcript?: string;
  analysis?: string;
  review: boolean;
  only?: Layout[];
  force: boolean;
  strict: boolean;
};

const parseArgs = (argv: string[]): Args => {
  const a: Args = { input: "", review: false, force: false, strict: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === "--slug") a.slug = argv[++i];
    else if (v === "--audio") a.audio = argv[++i];
    else if (v === "--audio-offset") a.audioOffset = Number(argv[++i]);
    else if (v === "--transcript") a.transcript = argv[++i];
    else if (v === "--analysis") a.analysis = argv[++i];
    else if (v === "--review") a.review = true;
    else if (v === "--force") a.force = true;
    else if (v === "--strict") a.strict = true;
    else if (v === "--only") a.only = [argv[++i] === "9x16" ? "portrait" : "landscape"];
    else if (!v.startsWith("--")) a.input = v;
    else throw new Error(`Unknown option ${v}`);
  }
  if (!a.input) throw new Error("Usage: npm run process -- <interview video> [--audio file] [--slug name] [--review]");
  return a;
};

export const processInterview = async (args: Args) => {
  const cfg = loadConfig();
  const input = path.resolve(args.input);
  if (!fs.existsSync(input)) throw new Error(`Not found: ${input}`);
  const slug = args.slug ?? slugify(path.basename(input, path.extname(input)));
  const dir = path.join(EPISODES_DIR, slug);
  fs.mkdirSync(dir, { recursive: true });
  const cached = (f: string) => !args.force && fs.existsSync(path.join(dir, f));
  console.log(`\n■ Winner Stays On — ${slug}`);

  // 1. Media
  const info = probe(input);
  if (!info.hasAudio) {
    throw new Error(
      args.audio
        ? "The video has no sound of its own, so the separate audio can't be synced automatically."
        : "The video has no audio track.",
    );
  }
  console.log(`▸ Source ${info.width}×${info.height} @ ${info.fps}fps, ${fmtTime(info.durationSec)}`);
  const pubDir = path.join(PUBLIC_DIR, "episodes", slug);
  fs.mkdirSync(pubDir, { recursive: true });
  const wav = path.join(dir, "audio.wav");
  const mtime = (f: string) => fs.statSync(f).mtimeMs;
  let videoRel: string;

  // Separate audio recording: find the offset, then render with it in place of the camera sound.
  const audioIn = args.audio ? path.resolve(args.audio) : undefined;
  if (audioIn && !fs.existsSync(audioIn)) throw new Error(`Not found: ${audioIn}`);
  const syncFile = path.join(dir, "sync.json");
  const prevSync = fs.existsSync(syncFile) ? readJson<{ key: string }>(syncFile) : { key: "camera" };
  const syncKey = audioIn ? `${audioIn}|${mtime(audioIn)}|${input}|${mtime(input)}|${args.audioOffset ?? "auto"}` : "camera";
  if (syncKey !== prevSync.key) {
    // The sound changed since last time: transcript, rounds and pauses must be redone from the new audio.
    for (const f of ["audio.wav", "transcript.json", "analysis.json"]) fs.rmSync(path.join(dir, f), { force: true });
  }

  if (audioIn) {
    videoRel = `episodes/${slug}/synced.mp4`;
    const out = path.join(PUBLIC_DIR, videoRel);
    if (args.force || syncKey !== prevSync.key || !fs.existsSync(out)) {
      console.log(`▸ Syncing separate audio: ${path.basename(audioIn)}`);
      let sync: { offsetSec: number; confidence: number };
      if (args.audioOffset !== undefined && Number.isFinite(args.audioOffset)) {
        sync = { offsetSec: args.audioOffset, confidence: 99 };
      } else {
        const camWav = path.join(dir, "camera-audio.wav");
        const extWav = path.join(dir, "external-audio.wav");
        extractWav(input, camWav);
        extractWav(audioIn, extWav);
        sync = findAudioOffset(camWav, extWav);
        fs.rmSync(camWav, { force: true });
        fs.rmSync(extWav, { force: true });
      }
      const where =
        sync.offsetSec >= 0
          ? `audio started ${sync.offsetSec.toFixed(2)}s before the camera`
          : `audio started ${(-sync.offsetSec).toFixed(2)}s after the camera`;
      console.log(`  ${where} · match strength ${sync.confidence.toFixed(1)}`);
      if (sync.confidence < 1.3) {
        console.log("  ⚠ Weak match — check lip sync in the finished video. If it is out, pass the right offset with --audio-offset <seconds>.");
      }
      console.log(`▸ Making the render copy${needsProxy(info) ? " (1080p)" : ""} with the synced audio`);
      makeRenderCopy(input, out, info, { path: audioIn, offsetSec: sync.offsetSec });
      writeJson(syncFile, { key: syncKey, ...sync });
    } else {
      console.log("▸ Synced audio (cached)");
    }
    if (!cached("audio.wav")) extractWav(out, wav);
  } else {
    if (needsProxy(info)) {
      // 4K / HEVC / HDR phone footage is too heavy to render from directly: make a 1080p H.264 copy once.
      videoRel = `episodes/${slug}/proxy.mp4`;
      const out = path.join(PUBLIC_DIR, videoRel);
      if (args.force || !fs.existsSync(out) || mtime(out) < mtime(input) || syncKey !== prevSync.key) {
        console.log(`▸ Making a 1080p render copy (${info.codec}${info.hdr ? ", HDR" : ""}) — one-off, may take a minute`);
        makeRenderCopy(input, out, info);
      } else {
        console.log("▸ Render copy (cached)");
      }
    } else {
      videoRel = `episodes/${slug}/source${path.extname(input).toLowerCase()}`;
      linkOrCopy(input, path.join(PUBLIC_DIR, videoRel));
    }
    writeJson(syncFile, { key: syncKey });
    if (!cached("audio.wav")) {
      console.log("▸ Extracting audio");
      extractWav(input, wav);
    }
  }
  // Remove render copies from earlier runs that this run no longer uses.
  for (const f of fs.readdirSync(pubDir)) if (`episodes/${slug}/${f}` !== videoRel) fs.rmSync(path.join(pubDir, f), { force: true });

  // 2. Player library
  let library = loadLibrary(cfg);
  syncLibraryToPublic(cfg, library);
  console.log(`▸ Player library: ${library.length} approved players`);
  ensureSfx();

  // 3. Transcript
  let transcript: Transcript;
  if (args.transcript) {
    transcript = loadTranscript(args.transcript);
    writeJson(path.join(dir, "transcript.json"), transcript);
  } else if (cached("transcript.json")) {
    transcript = loadTranscript(path.join(dir, "transcript.json"));
    console.log("▸ Transcript (cached)");
  } else {
    console.log(`▸ Transcribing with whisper.cpp (${cfg.transcription.model})`);
    transcript = await transcribeWav(cfg, wav, library.map((p) => p.name));
    writeJson(path.join(dir, "transcript.json"), transcript);
  }
  fs.writeFileSync(path.join(dir, "transcript.txt"), transcriptToText(transcript) + "\n");
  console.log(`  ${transcript.words.length} words`);

  // 4. Rounds
  let analysis: Analysis;
  if (args.analysis) {
    analysis = AnalysisSchema.parse(readJson(args.analysis));
    writeJson(path.join(dir, "analysis.json"), analysis);
  } else if (cached("analysis.json") && !args.transcript) {
    analysis = AnalysisSchema.parse(readJson(path.join(dir, "analysis.json")));
    console.log("▸ Analysis (cached)");
  } else {
    console.log(`▸ Identifying rounds with ${cfg.analysis.model}`);
    analysis = await analyseTranscript(cfg, transcript, library);
    writeJson(path.join(dir, "analysis.json"), analysis);
  }
  // Players with no photo yet: look for a freely licensed one on Wikipedia.
  if (cfg.photos?.fetchMissing !== false) {
    const missing = analysis.rounds
      .flatMap((r) => [r.champion, r.challenger])
      .filter((p) => !matchPlayer(library, p.library_id, p.spoken_name))
      .map((p) => p.spoken_name);
    if (missing.length) {
      console.log(`▸ Finding photos on Wikipedia for ${new Set(missing).size} players`);
      if ((await fetchMissingPhotos(cfg, missing)).length) {
        library = loadLibrary(cfg);
        syncLibraryToPublic(cfg, library);
      }
    }
  }
  const { rounds, warnings } = buildRounds(analysis, library, transcript.words);
  console.log(`  ${rounds.length} rounds`);
  if (!rounds.length) throw new Error("No rounds found — check transcript.txt and analysis.json.");

  // 5. Pauses
  console.log("▸ Finding pauses");
  const { silences, thresholdDb } = findSilences(loudnessProfile(wav), cfg.pauses);
  const plan0 = planCuts({
    durationSec: info.durationSec,
    silences,
    words: transcript.words,
    dramaticTimes: rounds.map((r) => r.decisionAt),
    cfg: cfg.pauses,
    // Chat before the first matchup ("is it recording?") is cut so the video starts on round 1.
    startAt:
      analysis.start_time ??
      (cfg.pauses.startAtFirstRound !== false ? firstQuestionStart(silences, rounds[0].introAt, cfg.pauses.leadInSec) : undefined),
  });
  // Hand-picked cuts (episodes/<slug>/cuts.json: [[from, to], ...] in seconds), e.g. to trim chat.
  const cutsFile = path.join(dir, "cuts.json");
  const extraCuts: [number, number][] = fs.existsSync(cutsFile) ? readJson(cutsFile) : [];
  const plan = applyExtraCuts(plan0, extraCuts);
  if (extraCuts.length) console.log(`  + ${extraCuts.length} hand-picked cut(s) from cuts.json`);
  console.log(
    `  silence threshold ${thresholdDb.toFixed(1)} dBFS · ${plan.cuts} cuts · ${plan.removedSec.toFixed(1)}s removed`,
  );

  // 6. Episode file (the single source of truth the template renders)
  const episode: Episode = {
    slug,
    seriesName: cfg.seriesName,
    video: videoRel,
    fps: info.fps,
    sourceWidth: info.width,
    sourceHeight: info.height,
    sourceDurationSec: info.durationSec,
    segments: plan.segments,
    rounds,
    branding: cfg.branding,
    sfx: cfg.sfx,
    audioFadeFrames: cfg.pauses.audioFadeFrames,
    punchInOnCuts: cfg.pauses.punchInOnCuts,
    punchInScale: cfg.pauses.punchInScale,
    portraitFocusX: cfg.formats.portrait.focusX,
    revealDelaySec: cfg.reveal?.delaySec ?? 0.8,
    voiceLufs: measureLufs(wav),
  };
  writeJson(path.join(dir, "episode.json"), episode);
  const used = rounds.flatMap((r) => [r.champion.image, r.challenger.image]).filter(Boolean).map((i) => i!.replace(/^library\//, ""));
  const credits = creditsText(cfg, used);
  const creditsFile = path.join(dir, "photo-credits.txt");
  if (credits) {
    fs.writeFileSync(creditsFile, credits);
    console.log(`▸ Photo credits for the video description: ${path.relative(ROOT, creditsFile)}`);
  } else fs.rmSync(creditsFile, { force: true });
  const review = reviewMarkdown({
    slug,
    rounds,
    warnings,
    notes: analysis.notes,
    removedSec: plan.removedSec,
    cuts: plan.cuts,
    sourceDurationSec: info.durationSec,
  });
  fs.writeFileSync(path.join(dir, "review.md"), review);
  console.log(`▸ Wrote ${path.relative(ROOT, dir)}/episode.json and review.md`);
  for (const w of warnings) console.log(`  ⚠ ${w}`);

  if (args.strict && rounds.some((r) => !r.champion.image || !r.challenger.image)) {
    throw new Error("--strict: some players have no approved photo (see review.md).");
  }
  if (args.review) {
    console.log(`\nReview ${path.relative(ROOT, dir)}/review.md, then: npm run render -- ${slug}`);
    return [];
  }

  // 7. Render both formats
  return renderEpisode(slug, args.only);
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  processInterview(parseArgs(process.argv.slice(2))).then(
    (outs) => outs.length && console.log("\n✓ Done:\n" + outs.map((o) => "  " + path.relative(ROOT, o)).join("\n")),
    (err) => {
      console.error(`\n✗ ${err instanceof Error ? err.message : err}`);
      process.exit(1);
    },
  );
}

export { parseArgs };

/**
 * Where the first question begins: the end of the last silence before the first round's
 * intro (so the opening words of the question are never clipped), else a safe margin before it.
 */
function firstQuestionStart(silences: { start: number; end: number }[], introAt: number, leadIn: number) {
  const before = silences.filter((s) => s.end <= introAt + 0.05 && s.end >= introAt - 2.5);
  const start = before.length ? before[before.length - 1].end : introAt - 0.25;
  return Math.max(0, start - Math.max(leadIn, 0.5));
}

/** Integrated loudness of a recording, in LUFS. */
function measureLufs(file: string): number | undefined {
  const r = spawnSync("ffmpeg", ["-nostats", "-i", file, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" });
  const m = [...(r.stderr ?? "").matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop();
  return m ? Number(m[1]) : undefined;
}

/** Removes the given [from, to] ranges from the kept segments. */
function applyExtraCuts(
  plan: { segments: { start: number; end: number }[]; removedSec: number; cuts: number },
  cuts: [number, number][],
) {
  let segs = plan.segments;
  for (const [a, b] of cuts) {
    segs = segs.flatMap((s) => {
      if (b <= s.start || a >= s.end) return [s];
      const out: { start: number; end: number }[] = [];
      if (a > s.start + 0.05) out.push({ start: s.start, end: a });
      if (b < s.end - 0.05) out.push({ start: b, end: s.end });
      return out;
    });
  }
  const before = plan.segments.reduce((t, s) => t + s.end - s.start, 0);
  const after = segs.reduce((t, s) => t + s.end - s.start, 0);
  return { segments: segs, removedSec: plan.removedSec + before - after, cuts: Math.max(0, segs.length - 1) };
}
