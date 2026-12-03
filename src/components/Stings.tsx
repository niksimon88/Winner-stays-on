import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { Branding, PlayerRef } from "../types";

export const IntroSting: React.FC<{ title: string; branding: Branding; portrait: boolean }> = ({
  title,
  branding,
  portrait,
}) => {
  const f = useCurrentFrame();
  const { fps, width, durationInFrames } = useVideoConfig();
  const inS = spring({ frame: f, fps, config: { damping: 13, stiffness: 160 } });
  const bar = interpolate(f, [4, 16], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const out = interpolate(f, [durationInFrames - 10, durationInFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const size = portrait ? width * 0.12 : width * 0.065;

  return (
    <AbsoluteFill
      style={{
        alignItems: "center",
        justifyContent: "center",
        background: `rgba(0,0,0,${0.45 * (1 - out)})`,
        fontFamily: branding.fontFamily,
      }}
    >
      <div style={{ transform: `translateY(${-out * 60}%) scale(${0.7 + 0.3 * inS})`, opacity: inS * (1 - out) }}>
        <div
          style={{
            color: branding.textColor,
            fontWeight: 900,
            fontSize: size,
            lineHeight: 0.95,
            textAlign: "center",
            textTransform: "uppercase",
            letterSpacing: 2,
            textShadow: "0 8px 30px rgba(0,0,0,0.5)",
          }}
        >
          {portrait ? title.split(" ").map((w) => <div key={w}>{w}</div>) : title}
        </div>
        <div
          style={{
            height: size * 0.12,
            marginTop: size * 0.2,
            background: `linear-gradient(90deg, ${branding.accentColor}, ${branding.winnerColor})`,
            transform: `scaleX(${bar})`,
            borderRadius: 999,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};

export const Outro: React.FC<{ champion: PlayerRef; streak: number; branding: Branding; portrait: boolean }> = ({
  champion,
  streak,
  branding,
  portrait,
}) => {
  const f = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const s = spring({ frame: f, fps, config: { damping: 14 } });
  const size = portrait ? width * 0.065 : width * 0.03;
  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: portrait ? height * 0.12 : height * 0.06,
        transform: `translate(-50%, ${(s - 1) * 150}%)`,
        opacity: s,
        background: "rgba(11,18,32,0.92)",
        border: `4px solid ${branding.winnerColor}`,
        boxShadow: `0 0 50px ${branding.winnerColor}`,
        borderRadius: size * 0.6,
        padding: `${size * 0.4}px ${size * 1}px`,
        textAlign: "center",
        fontFamily: branding.fontFamily,
        color: branding.textColor,
        whiteSpace: "nowrap",
      }}
    >
      <div style={{ fontWeight: 800, fontSize: size * 0.55, letterSpacing: 3, color: branding.winnerColor }}>
        FINAL CHAMPION
      </div>
      <div style={{ fontWeight: 900, fontSize: size, textTransform: "uppercase" }}>{champion.name}</div>
      {streak > 1 ? (
        <div style={{ fontWeight: 700, fontSize: size * 0.45, opacity: 0.8 }}>{streak} wins in a row</div>
      ) : null}
    </div>
  );
};
