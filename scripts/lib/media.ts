import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";

export type Probe = {
  durationSec: number;
  fps: number;
  width: number;
  height: number;
  hasAudio: boolean;
  codec: string;
  pixFmt: string;
  /** HDR footage (e.g. iPhone HLG / Dolby Vision, or PQ). */
  hdr: boolean;
};

export const probe = (file: string): Probe => {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "stream=codec_type,codec_name,pix_fmt,color_transfer,width,height,avg_frame_rate,r_frame_rate:format=duration", "-of", "json", file],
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
    codec: v.codec_name ?? "",
    pixFmt: v.pix_fmt ?? "",
    hdr: ["arib-std-b67", "smpte2084"].includes(v.color_transfer),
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

const hasFilter = (name: string) => {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8" });
  return new RegExp(`\\s${name}\\s`).test(r.stdout ?? "");
};

/** Whether the source is too heavy for the renderer to decode directly (4K, HEVC, HDR, 10-bit…). */
export const needsProxy = (p: Probe) =>
  Math.max(p.width, p.height) > 1920 || p.codec !== "h264" || p.hdr || !/^yuv420p$|^yuvj420p$/.test(p.pixFmt);

export type ExternalAudio = { path: string; offsetSec: number };

/** ffmpeg filter that shifts the separate audio so it lines up with the video. */
const alignFilter = (offsetSec: number) =>
  offsetSec >= 0
    ? `atrim=start=${offsetSec.toFixed(4)},asetpts=PTS-STARTPTS,aresample=48000,apad`
    : `adelay=${Math.round(-offsetSec * 1000)}:all=1,aresample=48000,apad`;

/**
 * Makes the copy of the interview that gets rendered:
 *  - heavy footage (4K / HEVC / HDR / 10-bit) is converted to a light 1080p H.264 SDR copy
 *    (otherwise the headless browser runs out of memory), constant frame rate;
 *  - if a separate audio recording is given, it replaces the camera sound, shifted into sync.
 */
export const makeRenderCopy = (input: string, output: string, p: Probe, audio?: ExternalAudio) => {
  const reencode = needsProxy(p);
  const args = ["-y", "-v", "error", "-stats", "-nostdin", "-i", input];
  if (audio) args.push("-i", audio.path);
  args.push("-map", "0:v:0", "-map", audio ? "1:a:0" : "0:a:0");
  if (reencode) {
    const landscape = p.width >= p.height;
    const filters: string[] = [];
    if (p.hdr && hasFilter("zscale") && hasFilter("tonemap")) {
      filters.push(
        "zscale=t=linear:npl=100",
        "format=gbrpf32le",
        "zscale=p=bt709",
        "tonemap=tonemap=hable:desat=0",
        "zscale=t=bt709:m=bt709:r=tv",
      );
    }
    filters.push(landscape ? "scale=w='min(1920,iw)':h=-2" : "scale=w=-2:h='min(1920,ih)'", "format=yuv420p");
    args.push(
      "-vf", filters.join(","),
      "-r", String(p.fps),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
      "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
    );
  } else {
    args.push("-c:v", "copy");
  }
  if (audio) args.push("-af", alignFilter(audio.offsetSec), "-shortest");
  args.push("-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output + ".part.mp4");
  const r = spawnSync("ffmpeg", args, { stdio: "inherit" });
  if (r.status !== 0) throw new Error("ffmpeg failed to make the render copy of the video");
  fs.renameSync(output + ".part.mp4", output);
};

/** File types accepted as a separate audio recording. */
export const AUDIO_EXT = /\.(wav|mp3|m4a|aac|aif|aiff|flac|ogg|opus|caf|wma)$/i;
