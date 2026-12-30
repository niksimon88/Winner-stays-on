import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PUBLIC_DIR = path.join(ROOT, "public");
export const EPISODES_DIR = path.join(ROOT, "episodes");
export const OUT_DIR = path.join(ROOT, "out");
export const WHISPER_DIR = path.join(ROOT, ".whisper");

export type SeriesConfig = {
  seriesName: string;
  libraryDir: string;
  transcription: { model: string; whisperCppVersion: string; language: string; primeWithPlayerNames: boolean };
  analysis: { model: string; effort: "low" | "medium" | "high" | "xhigh" | "max" };
  pauses: {
    silenceThresholdDb: number | "auto";
    minSilenceSec: number;
    maxPauseSec: number;
    keepPauseSec: number;
    dramaticPauseSec: number;
    leadInSec: number;
    /** First N seconds of the edit use the tighter "opening" pause lengths below. */
    openingSec?: number;
    /** Cut everything before the first matchup (default true). */
    startAtFirstRound?: boolean;
    openingKeepPauseSec?: number;
    openingDramaticPauseSec?: number;
    tailSec: number;
    audioFadeFrames: number;
    punchInOnCuts: boolean;
    punchInScale: number;
  };
  /** Download freely licensed photos from Wikipedia for players not in the library. */
  photos?: { fetchMissing: boolean };
  /** How long after the interviewee starts committing to a choice the winner is revealed. */
  reveal?: { delaySec: number };
  branding: import("../../src/types").Branding;
  sfx: import("../../src/types").SfxConfig;
  formats: {
    landscape: { enabled: boolean; width: number; height: number; suffix: string };
    portrait: { enabled: boolean; width: number; height: number; suffix: string; focusX: number };
  };
  /** Clean up and boost the voice in the finished video. */
  voice?: { enhance: boolean; loudnessLufs: number };
  render: { codec: "h264" | "h265"; crf: number; concurrency: number | null };
};

export const loadConfig = (): SeriesConfig =>
  JSON.parse(fs.readFileSync(path.join(ROOT, "config", "series.json"), "utf8"));

/** WSO_LIBRARY_DIR overrides the configured library (handy for testing). */
export const libraryPath = (cfg: SeriesConfig) => path.resolve(ROOT, process.env.WSO_LIBRARY_DIR ?? cfg.libraryDir);

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const fmtTime = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
};

export const writeJson = (file: string, data: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
};

export const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, "utf8"));
