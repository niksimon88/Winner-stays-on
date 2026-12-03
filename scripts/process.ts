/**
 * One command, raw interview in → both finished videos out.
 *
 *   npm run process -- path/to/interview.mp4 [options]
 *
 * Options
 *   --slug <name>          Episode name (default: from the file name)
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
import { extractWav, linkOrCopy, makeProxy, needsProxy, probe } from "./lib/media";
import { loadLibrary, syncLibraryToPublic } from "./lib/library";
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
    else if (v === "--transcript") a.transcript = argv[++i];
    else if (v === "--analysis") a.analysis = argv[++i];
    else if (v === "--review") a.review = true;
    else if (v === "--force") a.force = true;
    else if (v === "--strict") a.strict = true;
    else if (v === "--only") a.only = [argv[++i] === "9x16" ? "portrait" : "landscape"];
    else if (!v.startsWith("--")) a.input = v;
    else throw new Error(`Unknown option ${v}`);
  }
  if (!a.input) throw new Error("Usage: npm run process -- <interview video> [--slug name] [--review]");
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
  if (!info.hasAudio) throw new Error("The video has no audio track.");
  console.log(`▸ Source ${info.width}×${info.height} @ ${info.fps}fps, ${fmtTime(info.durationSec)}`);
  fs.mkdirSync(path.join(PUBLIC_DIR, "episodes", slug), { recursive: true });
  let videoRel: string;
  if (needsProxy(info)) {
    // 4K / HEVC / HDR phone footage is too heavy to render from directly: make a 1080p H.264 copy once.
    videoRel = `episodes/${slug}/proxy.mp4`;
    const proxyPath = path.join(PUBLIC_DIR, videoRel);
    const fresh = fs.existsSync(proxyPath) && fs.statSync(proxyPath).mtimeMs >= fs.statSync(input).mtimeMs;
    if (args.force || !fresh) {
      console.log(`▸ Making a 1080p render copy (${info.codec}${info.hdr ? ", HDR" : ""}) — one-off, may take a minute`);
      makeProxy(input, proxyPath, info);
    } else {
      console.log("▸ Render copy (cached)");
    }
    const old = path.join(PUBLIC_DIR, "episodes", slug, `source${path.extname(input).toLowerCase()}`);
    if (fs.existsSync(old)) fs.rmSync(old);
  } else {
    videoRel = `episodes/${slug}/source${path.extname(input).toLowerCase()}`;
    linkOrCopy(input, path.join(PUBLIC_DIR, videoRel));
  }
  const wav = path.join(dir, "audio.wav");
  if (!cached("audio.wav")) {
    console.log("▸ Extracting audio");
    extractWav(input, wav);
  }

  // 2. Player library
  const library = loadLibrary(cfg);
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
  const { rounds, warnings } = buildRounds(analysis, library, transcript.words);
  console.log(`  ${rounds.length} rounds`);
  if (!rounds.length) throw new Error("No rounds found — check transcript.txt and analysis.json.");

  // 5. Pauses
  console.log("▸ Finding pauses");
  const { silences, thresholdDb } = findSilences(loudnessProfile(wav), cfg.pauses);
  const plan = planCuts({
    durationSec: info.durationSec,
    silences,
    words: transcript.words,
    dramaticTimes: rounds.map((r) => r.decisionAt),
    cfg: cfg.pauses,
  });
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
  };
  writeJson(path.join(dir, "episode.json"), episode);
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
