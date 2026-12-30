import React from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { Branding, Round } from "../types";
import type { Geometry } from "../layout";
import { PlayerCard } from "./PlayerCard";

type Props = {
  round: Round;
  geo: Geometry;
  branding: Branding;
  /** Decision frame relative to the start of this round. */
  decisionFrame: number;
  /** Length of this round's sequence (until the next challenger is introduced). */
  durationInFrames: number;
  isFirst: boolean;
  championStreak: number;
  /** Which side the champion is on. Winners never move; the next challenger takes the loser's side. */
  championSide: "left" | "right";
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const RoundOverlay: React.FC<Props> = ({
  round,
  geo,
  branding,
  decisionFrame: D,
  durationInFrames,
  isFirst,
  championStreak,
  championSide,
}) => {
  const t = useCurrentFrame();
  const { fps } = useVideoConfig();
  const d = t - D;

  const enterSpring = { damping: 16, mass: 0.7, stiffness: 140 };
  // Cards rise up from below the frame and drop back down when they lose.
  const offBottom = geo.height + geo.cardH * 0.15;
  const leftX = geo.championX;
  const rightX = geo.challengerX;

  // --- Entrances (slide up) ----------------------------------------------------
  const champIn = isFirst ? spring({ frame: t, fps, config: enterSpring }) : 1;
  const chalIn = spring({ frame: t - (isFirst ? 8 : 0), fps, config: enterSpring });

  // --- Decision ----------------------------------------------------------------
  const winAmt = interpolate(d, [0, 8], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const bump = interpolate(d, [0, 6, 16], [1, 1.1, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  // Loser slides down off screen.
  const loserOut = interpolate(d, [10, 26], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.in(Easing.cubic),
  });
  // Green carried over from the previous round fades as the new challenger arrives.
  const carry = isFirst ? 0 : interpolate(t, [0, 14], [1, 0], { extrapolateRight: "clamp" });
  // The tag fades out just before the next challenger arrives.
  const tagFade = interpolate(t, [durationInFrames - 10, durationInFrames], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const champWins = round.winner === "champion";
  const winnerStreak = champWins ? championStreak + 1 : 1;

  // Each card stays on its own side for the whole round.
  const champX = championSide === "left" ? leftX : rightX;
  const chalX = championSide === "left" ? rightX : leftX;
  const yFor = (inAmt: number, out: number) => lerp(lerp(offBottom, geo.cardY, inAmt), offBottom, out);
  const champY = yFor(champIn, champWins ? 0 : loserOut);
  const chalY = yFor(chalIn, champWins ? loserOut : 0);
  const champRot = 0;
  const chalRot = 0;
  const champOpacity = 1;
  const chalOpacity = 1;

  // VS badge
  const vsIn = spring({ frame: t - 10, fps, config: { damping: 10, stiffness: 180 } });
  const vsOut = interpolate(d, [0, 8], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const vsScale = vsIn * vsOut;

  // Round label
  const labelIn = spring({ frame: t, fps, config: { damping: 14 } });
  const labelOut = interpolate(t, [fps * 2.4, fps * 2.8], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  const showChampion = loserOut < 1 || champWins;
  const showChallenger = loserOut < 1 || !champWins;

  return (
    <>
      {branding.showRoundLabel ? (
        <div
          style={{
            position: "absolute",
            left: "50%",
            top: geo.roundLabelY,
            transform: `translate(-50%, ${(-1 + labelIn) * 120 - labelOut * 160}%)`,
            opacity: Math.min(labelIn, 1 - labelOut),
            background: "rgba(11,18,32,0.88)",
            border: `3px solid ${branding.accentColor}`,
            color: branding.textColor,
            fontFamily: branding.fontFamily,
            fontWeight: 900,
            fontSize: geo.roundLabelSize,
            letterSpacing: 2,
            padding: `${geo.roundLabelSize * 0.2}px ${geo.roundLabelSize * 0.8}px`,
            borderRadius: 999,
            whiteSpace: "nowrap",
          }}
        >
          ROUND {round.index}
        </div>
      ) : null}

      {vsScale > 0.01 ? (
        <div
          style={{
            position: "absolute",
            left: geo.vsX - geo.vsSize / 2,
            top: geo.vsY - geo.vsSize / 2,
            width: geo.vsSize,
            height: geo.vsSize,
            borderRadius: "50%",
            background: branding.accentColor,
            color: "#111",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: branding.fontFamily,
            fontWeight: 900,
            fontSize: geo.vsSize * 0.42,
            transform: `scale(${vsScale}) rotate(${(1 - vsIn) * -30}deg)`,
            boxShadow: "0 10px 30px rgba(0,0,0,0.4)",
          }}
        >
          VS
        </div>
      ) : null}

      {showChampion ? (
        <PlayerCard
          player={round.champion}
          geo={geo}
          branding={branding}
          x={champX}
          y={champY}
          rotate={champRot}
          opacity={champOpacity}
          win={Math.max(carry, champWins ? winAmt : 0)}
          scale={champWins ? bump : 1}
          tag={branding.showResultTag && champWins && d >= 0 ? "STAYS ON" : null}
          tagOpacity={tagFade}
          streak={branding.showStreak ? (champWins && d >= 0 ? winnerStreak : championStreak) : 0}
        />
      ) : null}
      {showChallenger ? (
        <PlayerCard
          player={round.challenger}
          geo={geo}
          branding={branding}
          x={chalX}
          y={chalY}
          rotate={chalRot}
          opacity={chalOpacity}
          win={!champWins ? winAmt : 0}
          scale={!champWins ? bump : 1}
          tag={branding.showResultTag && !champWins && d >= 0 ? "NEW CHAMPION" : null}
          tagOpacity={tagFade}
          streak={branding.showStreak && !champWins && d >= 0 ? winnerStreak : 0}
        />
      ) : null}
    </>
  );
};
