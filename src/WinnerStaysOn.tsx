import React, { useMemo, useState } from "react";
import { AbsoluteFill, Audio, Sequence, cancelRender, continueRender, delayRender, staticFile, useVideoConfig } from "remotion";
import { loadFont } from "@remotion/fonts";
import type { CalculateMetadataFunction } from "remotion";
import type { CompositionProps } from "./types";
import { buildFrameSegments, sourceToOutputFrame, totalFrames } from "./timeline";
import { getGeometry } from "./layout";
import { CutVideo } from "./components/CutVideo";
import { RoundOverlay } from "./components/RoundOverlay";
import { IntroSting, Outro } from "./components/Stings";

export const calculateMetadata: CalculateMetadataFunction<CompositionProps> = ({ props }) => {
  const { episode } = props;
  const segs = buildFrameSegments(episode.segments, episode.fps);
  return { durationInFrames: Math.max(1, totalFrames(segs)), fps: episode.fps };
};

const useFont = (family: string, file: string | null) => {
  useState(() => {
    if (!file) return null;
    const handle = delayRender(`Loading font ${file}`);
    loadFont({ family, url: staticFile(file), weight: "100 900" })
      .then(() => continueRender(handle))
      .catch((err) => cancelRender(err));
    return null;
  });
};

export const WinnerStaysOn: React.FC<CompositionProps> = ({ episode, layout }) => {
  const { width, height, fps } = useVideoConfig();
  const { branding, sfx } = episode;
  useFont(branding.fontFamily, branding.fontFile);
  const fontFamily = `${branding.fontFamily}, "Arial Black", Arial, sans-serif`;
  const brand = { ...branding, fontFamily };

  const portrait = layout === "portrait";
  const geo = getGeometry(layout, width, height);
  const segs = useMemo(() => buildFrameSegments(episode.segments, fps), [episode.segments, fps]);
  const total = totalFrames(segs);

  const rounds = useMemo(() => {
    const sorted = [...episode.rounds].sort((a, b) => a.introAt - b.introAt);
    let streak = 0;
    let side: "left" | "right" = "left";
    return sorted.map((r, i) => {
      const championSide = side;
      // The winner keeps their side; if the challenger wins, the champion side flips to theirs.
      if (r.winner === "challenger") side = side === "left" ? "right" : "left";
      const introF = sourceToOutputFrame(r.introAt, segs, fps);
      const nextIntro = i + 1 < sorted.length ? sourceToOutputFrame(sorted[i + 1].introAt, segs, fps) : total;
      const endF = Math.max(introF + 1, nextIntro);
      let decisionF = sourceToOutputFrame(r.decisionAt, segs, fps) + Math.round((episode.revealDelaySec ?? 0) * fps);
      decisionF = Math.min(Math.max(decisionF, introF + Math.round(fps * 0.8)), endF - 1);
      const championStreak = i === 0 ? 0 : streak;
      streak = r.winner === "champion" ? championStreak + 1 : 1;
      return { round: r, introF, endF, decisionF, championStreak, winnerStreak: streak, championSide };
    });
  }, [episode.rounds, episode.revealDelaySec, segs, fps, total]);

  const last = rounds[rounds.length - 1];
  const outroFrom = last ? Math.max(last.decisionF + fps * 2, total - fps * 4) : total;

  const cues: { frame: number; src: string; volume: number }[] = [];
  if (sfx.enabled) {
    // Effects are full-level samples; a quiet recording would be buried under them, so scale
    // them to the voice (reference: a voice at -16 LUFS plays effects at the set volume).
    const voiceGain = episode.voiceLufs ? Math.min(1, Math.max(0.03, Math.pow(10, (episode.voiceLufs + 16) / 20))) : 1;
    const v = sfx.volume * voiceGain;
    if (brand.showIntroSting) cues.push({ frame: 0, src: sfx.enter, volume: v * 0.8 });
    for (const r of rounds) {
      cues.push({ frame: r.introF, src: sfx.enter, volume: v });
      cues.push({ frame: r.introF + 10, src: sfx.vs, volume: v * 0.8 });
      cues.push({ frame: r.decisionF, src: sfx.winner, volume: v });
      cues.push({ frame: r.decisionF + 10, src: sfx.loserExit, volume: v * 0.9 });
    }
    if (brand.showOutro && last && outroFrom < total) cues.push({ frame: outroFrom, src: sfx.round, volume: v });
  }

  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      <CutVideo
        src={episode.video}
        segments={segs}
        fadeFrames={episode.audioFadeFrames}
        punchIn={episode.punchInOnCuts}
        punchInScale={episode.punchInScale}
        objectPosition={portrait ? `${episode.portraitFocusX * 100}% 50%` : "50% 50%"}
        fps={fps}
      />

      {rounds.map((r, i) => (
        <Sequence key={i} from={r.introF} durationInFrames={r.endF - r.introF} name={`Round ${r.round.index}`}>
          <RoundOverlay
            round={r.round}
            geo={geo}
            branding={brand}
            decisionFrame={r.decisionF - r.introF}
            durationInFrames={r.endF - r.introF}
            isFirst={i === 0}
            championStreak={r.championStreak}
            championSide={r.championSide}
          />
        </Sequence>
      ))}

      {brand.showIntroSting ? (
        <Sequence from={0} durationInFrames={Math.round(fps * 1.1)} name="Intro sting">
          <IntroSting title={episode.seriesName} branding={brand} portrait={portrait} />
        </Sequence>
      ) : null}

      {brand.showOutro && last && outroFrom < total ? (
        <Sequence from={outroFrom} name="Outro">
          <Outro
            champion={last.round.winner === "champion" ? last.round.champion : last.round.challenger}
            streak={last.winnerStreak}
            branding={brand}
            portrait={portrait}
          />
        </Sequence>
      ) : null}

      {cues
        .filter((c) => c.frame < total)
        .map((c, i) => (
          <Sequence key={`sfx-${i}`} from={c.frame} durationInFrames={Math.round(fps * 2)} name="sfx">
            <Audio src={staticFile(c.src)} volume={c.volume} />
          </Sequence>
        ))}
    </AbsoluteFill>
  );
};
