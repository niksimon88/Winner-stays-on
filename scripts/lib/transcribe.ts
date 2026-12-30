import fs from "node:fs";
import path from "node:path";
import {
  downloadWhisperModel,
  installWhisperCpp,
  toCaptions,
  transcribe as whisperTranscribe,
  type WhisperModel,
} from "@remotion/install-whisper-cpp";
import { WHISPER_DIR, type SeriesConfig } from "./config";

export type Word = { text: string; start: number; end: number };
export type TranscriptSegment = { text: string; start: number; end: number };
export type Transcript = { words: Word[]; segments: TranscriptSegment[] };

/** Installs whisper.cpp and the model into .whisper/ (once). */
export const ensureWhisper = async (cfg: SeriesConfig) => {
  const { whisperCppVersion, model } = cfg.transcription;
  const whisperPath = path.join(WHISPER_DIR, "whisper.cpp");
  await installWhisperCpp({ to: whisperPath, version: whisperCppVersion, printOutput: true });
  // A failed download can leave a tiny error page behind that looks like a model: remove it and retry.
  const modelFile = path.join(whisperPath, `ggml-${model}.bin`);
  if (fs.existsSync(modelFile) && fs.statSync(modelFile).size < 10_000_000) fs.rmSync(modelFile);
  await downloadWhisperModel({ model: model as WhisperModel, folder: whisperPath, printOutput: true });
  if (!fs.existsSync(modelFile) || fs.statSync(modelFile).size < 10_000_000) {
    fs.rmSync(modelFile, { force: true });
    throw new Error("The speech model didn't download properly. Check your internet connection and run npm run setup again.");
  }
  return whisperPath;
};

export const transcribeWav = async (
  cfg: SeriesConfig,
  wavPath: string,
  playerNames: string[],
): Promise<Transcript> => {
  const whisperPath = await ensureWhisper(cfg);
  const additionalArgs: [string, string][] = [];
  if (cfg.transcription.primeWithPlayerNames && playerNames.length) {
    // whisper.cpp's initial prompt biases spelling towards these names (≈224 token limit).
    let prompt = "Rugby interview. Players: ";
    for (const n of playerNames) {
      if (prompt.length + n.length > 700) break;
      prompt += n + ", ";
    }
    additionalArgs.push(["--prompt", prompt.replace(/, $/, ".")]);
  }
  const json = await whisperTranscribe({
    inputPath: wavPath,
    whisperPath,
    whisperCppVersion: cfg.transcription.whisperCppVersion,
    model: cfg.transcription.model as WhisperModel,
    tokenLevelTimestamps: true,
    language: cfg.transcription.language as any,
    additionalArgs,
    printOutput: false,
    onProgress: (p) => process.stdout.write(`\r  transcribing… ${Math.round(p * 100)}%   `),
  });
  process.stdout.write("\n");

  const { captions } = toCaptions({ whisperCppOutput: json });
  const words: Word[] = captions
    .map((c) => ({ text: c.text.trim(), start: c.startMs / 1000, end: c.endMs / 1000 }))
    .filter((w) => w.text && !/^\[.*\]$/.test(w.text));
  const segments: TranscriptSegment[] = json.transcription
    .map((t) => ({ text: t.text.trim(), start: t.offsets.from / 1000, end: t.offsets.to / 1000 }))
    .filter((s) => s.text);
  return { words, segments };
};

export const loadTranscript = (file: string): Transcript => {
  const t = JSON.parse(fs.readFileSync(file, "utf8")) as Transcript;
  if (!Array.isArray(t.words) || !Array.isArray(t.segments)) {
    throw new Error(`${file} is not a transcript ({ words: [...], segments: [...] })`);
  }
  return t;
};

/** Plain-text transcript with timestamps, for humans and for the analysis step. */
export const transcriptToText = (t: Transcript) =>
  t.segments.map((s) => `[${s.start.toFixed(1)}–${s.end.toFixed(1)}] ${s.text}`).join("\n");
