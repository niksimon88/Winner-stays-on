import fs from "node:fs";
import type { SeriesConfig } from "./config";
import type { Segment } from "../../src/types";
import type { Word } from "./transcribe";

/**
 * Pause removal.
 *
 * A stretch is only cut if the AUDIO is quiet there — so laughter, "ohhh", sighs and
 * other reactions (which speech-to-text usually skips) are always kept. Long silences
 * are shortened to a natural beat rather than removed, and the beat right before a
 * decision is kept longer for drama.
 */

const WINDOW_SEC = 0.02;

/** RMS loudness (dBFS) per 20 ms window of a 16 kHz mono s16le WAV. */
export const loudnessProfile = (wavPath: string): { db: Float32Array; windowSec: number } => {
  const buf = fs.readFileSync(wavPath);
  // Find the "data" chunk instead of assuming a 44-byte header.
  let off = 12;
  let dataStart = 44;
  let dataLen = buf.length - 44;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "data") {
      dataStart = off + 8;
      dataLen = Math.min(size, buf.length - dataStart);
      break;
    }
    off += 8 + size + (size % 2);
  }
  const sampleRate = buf.readUInt32LE(24);
  const win = Math.round(sampleRate * WINDOW_SEC);
  const samples = Math.floor(dataLen / 2);
  const n = Math.floor(samples / win);
  const db = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    const base = dataStart + i * win * 2;
    for (let j = 0; j < win; j++) {
      const v = buf.readInt16LE(base + j * 2) / 32768;
      sum += v * v;
    }
    db[i] = 10 * Math.log10(sum / win + 1e-10);
  }
  return { db, windowSec: WINDOW_SEC };
};

const percentile = (arr: Float32Array, p: number) => {
  const s = Array.from(arr).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

/** Silent stretches, using an adaptive threshold between the room's noise floor and speech level. */
export const findSilences = (
  profile: { db: Float32Array; windowSec: number },
  cfg: SeriesConfig["pauses"],
): { silences: Silence[]; thresholdDb: number } => {
  const { db, windowSec } = profile;
  let threshold: number;
  const floor = percentile(db, 0.1);
  if (cfg.silenceThresholdDb === "auto") {
    const speech = percentile(db, 0.85);
    threshold = floor + Math.max(6, (speech - floor) * 0.3);
  } else {
    threshold = cfg.silenceThresholdDb;
  }
  // Light smoothing so single loud/quiet windows don't flicker.
  const quiet = (i: number) => {
    let m = -Infinity;
    for (let k = Math.max(0, i - 2); k <= Math.min(db.length - 1, i + 2); k++) m = Math.max(m, db[k]);
    return m < threshold;
  };
  const silences: Silence[] = [];
  let startIdx: number | null = null;
  for (let i = 0; i <= db.length; i++) {
    const q = i < db.length && quiet(i);
    if (q && startIdx === null) startIdx = i;
    if (!q && startIdx !== null) {
      const start = startIdx * windowSec;
      const end = i * windowSec;
      if (end - start >= cfg.minSilenceSec) {
        // Loudest moment inside (ignoring the edges): near the background hum means nobody is talking,
        // however speech-to-text has placed its word timings.
        let peak = -Infinity;
        for (let k = startIdx + 3; k < i - 3; k++) peak = Math.max(peak, db[k]);
        silences.push({ start, end, clean: peak < floor + 10 });
      }
      startIdx = null;
    }
  }
  return { silences, thresholdDb: threshold };
};

/** A quiet stretch; `clean` = no sign of even quiet speech in it. */
export type Silence = Segment & { clean?: boolean };

export type PausePlan = { segments: Segment[]; removedSec: number; cuts: number };

export const planCuts = (opts: {
  durationSec: number;
  /** Start the edit here instead of at the first word (e.g. just before round 1). */
  startAt?: number;
  silences: Silence[];
  words: Word[];
  /** Times where a longer, dramatic pause should be kept (e.g. just before a decision). */
  dramaticTimes: number[];
  cfg: SeriesConfig["pauses"];
}): PausePlan => {
  const { durationSec, silences, words, dramaticTimes, cfg } = opts;

  // Trim dead air before the first word and after the last.
  const firstWord = words.length ? words[0].start : 0;
  const lastWord = words.length ? words[words.length - 1].end : durationSec;
  const regionStart = Math.max(0, opts.startAt ?? firstWord - cfg.leadInSec);
  const regionEnd = Math.min(durationSec, lastWord + cfg.tailSec);

  const removals: Segment[] = [];
  for (const s of silences) {
    const start = Math.max(s.start, regionStart);
    const end = Math.min(s.end, regionEnd);
    const len = end - start;
    if (len <= (start < regionStart + (cfg.openingSec ?? 0) ? Math.min(cfg.maxPauseSec, 0.35) : cfg.maxPauseSec)) continue;
    // Silence that runs into the lead-in / tail is already trimmed by the region itself.
    if (start <= regionStart + 0.01 || end >= regionEnd - 0.01) continue;
    // Whisper sometimes places a quietly spoken word inside a "silence": don't cut through it.
    const swallowsWord = !s.clean && words.some((w) => {
      const overlap = Math.min(w.end, end) - Math.max(w.start, start);
      return overlap > 0.5 * (w.end - w.start) && w.end - w.start > 0.12;
    });
    if (swallowsWord) continue;
    const dramatic = dramaticTimes.some((t) => t >= start - 0.3 && t <= end + 1.5);
    // The opening is kept extra tight so the video gets going straight away.
    const opening = start < regionStart + (cfg.openingSec ?? 0);
    const keep = opening
      ? dramatic
        ? (cfg.openingDramaticPauseSec ?? cfg.dramaticPauseSec)
        : (cfg.openingKeepPauseSec ?? cfg.keepPauseSec)
      : dramatic
        ? cfg.dramaticPauseSec
        : cfg.keepPauseSec;
    if (len <= keep + 0.05) continue;
    removals.push({ start: start + keep / 2, end: end - keep / 2 });
  }

  const segments: Segment[] = [];
  let cursor = regionStart;
  for (const r of removals) {
    if (r.start > cursor) segments.push({ start: cursor, end: r.start });
    cursor = Math.max(cursor, r.end);
  }
  if (regionEnd > cursor) segments.push({ start: cursor, end: regionEnd });

  // Fold tiny slivers (< 0.12 s) into their neighbours' gaps — they're usually clicks or breaths.
  const cleaned = segments.filter((s) => s.end - s.start >= 0.12);
  const kept = cleaned.reduce((a, s) => a + (s.end - s.start), 0);
  const round = (s: Segment) => ({ start: +s.start.toFixed(3), end: +s.end.toFixed(3) });
  return { segments: cleaned.map(round), removedSec: durationSec - kept, cuts: Math.max(0, cleaned.length - 1) };
};
