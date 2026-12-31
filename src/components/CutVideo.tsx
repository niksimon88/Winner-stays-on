import React from "react";
import { AbsoluteFill, OffthreadVideo, Sequence, staticFile } from "remotion";
import type { FrameSegment } from "../timeline";

type Props = {
  src: string;
  segments: FrameSegment[];
  fadeFrames: number;
  punchIn: boolean;
  punchInScale: number;
  objectPosition: string;
  fps: number;
};

/**
 * Plays only the kept parts of the source, back to back. Every cut gets a tiny audio
 * fade (no clicks) and, optionally, an alternating punch-in to hide the jump cut.
 */
export const CutVideo: React.FC<Props> = ({ src, segments, fadeFrames, punchIn, punchInScale, objectPosition, fps }) => {
  if (!src) {
    // Studio preview with no episode loaded.
    return (
      <AbsoluteFill
        style={{
          background: "radial-gradient(circle at 50% 35%, #334155, #0b1220)",
          color: "rgba(255,255,255,0.55)",
          fontFamily: "Inter, Arial, sans-serif",
          fontSize: 28,
          alignItems: "center",
          paddingTop: "30%",
          textAlign: "center",
        }}
      >
        Preview — load an interview with
        <br />
        npm run studio -- --props=episodes/&lt;slug&gt;/episode.json
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      {segments.map((s, i) => {
        const scale = punchIn && i % 2 === 1 ? punchInScale : 1;
        const fade = Math.max(1, fadeFrames);
        return (
          <Sequence key={i} from={s.outFrom} durationInFrames={s.durationInFrames} premountFor={fps}>
            <AbsoluteFill style={{ transform: `scale(${scale})`, transformOrigin: "50% 35%" }}>
              <OffthreadVideo
                src={staticFile(src)}
                trimBefore={s.sourceFrom}
                volume={(f) => Math.min(1, i === 0 ? 1 : (f + 1) / fade, (s.durationInFrames - f) / fade)}
                style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition }}
              />
            </AbsoluteFill>
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
