import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";

export type Probe = { durationSec: number; fps: number; width: number; height: number; hasAudio: boolean };

export const probe = (file: string): Probe => {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "stream=codec_type,width,height,avg_frame_rate,r_frame_rate:format=duration", "-of", "json", file],
    { encoding: "utf8" },
  );
  const j = JSON.parse(out);
  const v = j.streams.find((s: any) => s.codec_type === "video");
  if (!v) throw new Error(`No video stream in ${file}`);
  const rate = (r: string) => {
    const [a, b] = r.split("/").map(Number);
    return b ? a / b : a;
  };
  const raw = rate(v.avg_frame_rate !== "0/0" ? v.avg_frame_rate : v.r_frame_rate);
  // Remotion needs an integer fps. 29.97 → 30, 23.976 → 24, 59.94 → 60.
  const fps = Math.round(raw) || 30;
  return {
    durationSec: Number(j.format.duration),
    fps: Math.min(fps, 60),
    width: v.width,
    height: v.height,
    hasAudio: j.streams.some((s: any) => s.codec_type === "audio"),
  };
};

/** 16 kHz mono 16-bit WAV — what whisper.cpp wants, and what we measure loudness on. */
export const extractWav = (input: string, output: string) => {
  const r = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", input, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", output], {
    stdio: "inherit",
  });
  if (r.status !== 0) throw new Error("ffmpeg failed to extract audio");
};

/** Hard-link (instant, no extra disk) or fall back to copying. */
export const linkOrCopy = (src: string, dest: string) => {
  if (fs.existsSync(dest)) fs.rmSync(dest);
  try {
    fs.linkSync(src, dest);
  } catch {
    fs.copyFileSync(src, dest);
  }
};
