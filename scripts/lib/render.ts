import fs from "node:fs";
import path from "node:path";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { OUT_DIR, PUBLIC_DIR, ROOT, loadConfig, readJson, EPISODES_DIR } from "./config";
import { spawnSync } from "node:child_process";
import { linkOrCopy } from "./media";
import type { CompositionProps, Episode, Layout } from "../../src/types";

/**
 * Voice clean-up on the finished video (picture untouched): remove rumble, light noise
 * reduction, a little presence, gentle compression to even out loud and quiet words,
 * then loudness to the level YouTube / TikTok play at.
 */
const enhanceVoice = (file: string, lufs: number) => {
  const tmp = file.replace(/\.mp4$/, ".voice.mp4");
  const af = [
    "highpass=f=80",
    "afftdn=nr=10:nf=-40",
    // Levels the two voices: lifts the quieter off-camera questions toward the answers.
    "dynaudnorm=f=200:g=9:p=0.9:m=8:s=10",
    "equalizer=f=3000:t=q:w=1:g=2",
    "acompressor=threshold=0.1:ratio=3:attack=5:release=150:makeup=1.5",
    `loudnorm=I=${lufs}:TP=-1.5:LRA=9`,
    "aresample=48000",
  ].join(",");
  const r = spawnSync(
    "ffmpeg",
    ["-y", "-v", "error", "-i", file, "-map", "0", "-c:v", "copy", "-af", af, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", tmp],
    { stdio: "inherit" },
  );
  if (r.status !== 0) {
    console.log("  ⚠ voice enhancement failed, keeping the original sound");
    fs.rmSync(tmp, { force: true });
    return;
  }
  fs.renameSync(tmp, file);
};

/**
 * Stage a minimal public folder (hard links, so no extra disk) containing just this
 * episode's video, the sound effects, fonts and the photos it uses — then bundle with
 * it symlinked rather than copying multi-GB footage into every bundle.
 */
const stagePublic = (episode: Episode) => {
  const stage = path.join(OUT_DIR, ".stage", episode.slug, "public");
  fs.rmSync(stage, { recursive: true, force: true });
  const files = new Set<string>([episode.video]);
  for (const k of ["enter", "vs", "winner", "loserExit", "round"] as const) files.add(episode.sfx[k]);
  if (episode.branding.fontFile) files.add(episode.branding.fontFile);
  for (const r of episode.rounds) for (const p of [r.champion, r.challenger]) if (p.image) files.add(p.image);
  for (const rel of files) {
    const src = path.join(PUBLIC_DIR, rel);
    if (!fs.existsSync(src)) throw new Error(`Missing public/${rel}`);
    const dest = path.join(stage, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    linkOrCopy(src, dest);
  }
  return stage;
};

export const renderEpisode = async (slug: string, only?: Layout[]) => {
  const cfg = loadConfig();
  const episode = readJson<Episode>(path.join(EPISODES_DIR, slug, "episode.json"));
  // Always use the current setting, so changing it only needs a re-render.
  episode.revealDelaySec = cfg.reveal?.delaySec ?? episode.revealDelaySec ?? 0.8;
  episode.branding = { ...episode.branding, ...cfg.branding };
  episode.sfx = { ...episode.sfx, ...cfg.sfx };
  const publicDir = stagePublic(episode);

  console.log("▸ Bundling template…");
  const serveUrl = await bundle({
    entryPoint: path.join(ROOT, "src", "index.ts"),
    publicDir,
    symlinkPublicDir: true,
    onProgress: () => undefined,
  });

  // Optional: use an already-installed Chrome/Chromium instead of Remotion's download.
  const browserExecutable = process.env.BROWSER_EXECUTABLE || null;
  const outputs: string[] = [];
  const jobs: { layout: Layout; id: string; suffix: string; enabled: boolean }[] = [
    { layout: "landscape", id: "WinnerStaysOn-16x9", ...cfg.formats.landscape },
    { layout: "portrait", id: "WinnerStaysOn-9x16", ...cfg.formats.portrait },
  ];
  for (const job of jobs) {
    if (!job.enabled || (only && !only.includes(job.layout))) continue;
    const inputProps: CompositionProps = { episode, layout: job.layout };
    const composition = await selectComposition({ serveUrl, id: job.id, inputProps, browserExecutable, timeoutInMilliseconds: 120_000 });
    const outputLocation = path.join(OUT_DIR, slug, `${slug}-${job.suffix}.mp4`);
    fs.mkdirSync(path.dirname(outputLocation), { recursive: true });
    console.log(`▸ Rendering ${job.suffix} (${composition.width}×${composition.height}, ${(composition.durationInFrames / composition.fps).toFixed(1)}s)`);
    let last = -1;
    await renderMedia({
      serveUrl,
      composition,
      inputProps,
      codec: cfg.render.codec,
      crf: cfg.render.crf,
      concurrency: cfg.render.concurrency,
      timeoutInMilliseconds: 120_000,
      browserExecutable,
      outputLocation,
      onProgress: ({ progress }) => {
        const pct = Math.floor(progress * 100);
        if (pct !== last) {
          last = pct;
          process.stdout.write(`\r  ${pct}%   `);
        }
      },
    });
    process.stdout.write("\n");
    if (cfg.voice?.enhance !== false) enhanceVoice(outputLocation, cfg.voice?.loudnessLufs ?? -14);
    console.log(`  ✓ ${path.relative(ROOT, outputLocation)}`);
    outputs.push(outputLocation);
  }
  fs.rmSync(path.join(OUT_DIR, ".stage", slug), { recursive: true, force: true });
  return outputs;
};
