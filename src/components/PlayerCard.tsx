import React from "react";
import { Img, interpolateColors, staticFile } from "remotion";
import type { Branding, PlayerRef } from "../types";
import type { Geometry } from "../layout";

type Props = {
  player: PlayerRef;
  geo: Geometry;
  branding: Branding;
  x: number;
  y: number;
  /** 0 = neutral, 1 = fully highlighted as winner. */
  win: number;
  scale?: number;
  rotate?: number;
  opacity?: number;
  /** Text shown in the tag above the card when highlighted, e.g. "STAYS ON". */
  tag?: string | null;
  tagOpacity?: number;
  streak?: number;
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase())
    .slice(0, 2)
    .join("");

export const PlayerCard: React.FC<Props> = ({
  player,
  geo,
  branding,
  x,
  y,
  win,
  scale = 1,
  rotate = 0,
  opacity = 1,
  tag,
  tagOpacity = 1,
  streak = 0,
}) => {
  const border = interpolateColors(win, [0, 1], ["rgba(255,255,255,0.85)", branding.winnerColor]);
  const plate = interpolateColors(win, [0, 1], [branding.cardColor, branding.winnerColor]);
  const bw = Math.max(4, Math.round(geo.cardW * 0.022));
  const radius = Math.round(geo.cardW * 0.06);

  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        width: geo.cardW,
        height: geo.cardH,
        transform: `scale(${scale}) rotate(${rotate}deg)`,
        transformOrigin: "50% 100%",
        opacity,
        fontFamily: branding.fontFamily,
      }}
    >
      {tag && win > 0.01 ? (
        <div
          style={{
            position: "absolute",
            left: "50%",
            top: -geo.nameSize * 1.9,
            transform: `translateX(-50%) scale(${0.6 + 0.4 * win})`,
            opacity: win * tagOpacity,
            background: branding.winnerColor,
            color: "#04130A",
            fontWeight: 900,
            fontSize: geo.nameSize * 0.82,
            letterSpacing: 1,
            padding: `${geo.nameSize * 0.18}px ${geo.nameSize * 0.6}px`,
            borderRadius: 999,
            whiteSpace: "nowrap",
            boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
          }}
        >
          {tag}
        </div>
      ) : null}
      <div
        style={{
          width: "100%",
          height: "100%",
          borderRadius: radius,
          overflow: "hidden",
          border: `${bw}px solid ${border}`,
          boxShadow: `0 14px 40px rgba(0,0,0,0.45), 0 0 ${60 * win}px ${border}`,
          background: branding.cardColor,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div style={{ position: "relative", width: "100%", height: geo.photoH, overflow: "hidden" }}>
          {player.image ? (
            <Img
              src={staticFile(player.image)}
              style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "50% 20%" }}
            />
          ) : (
            <div
              style={{
                width: "100%",
                height: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "linear-gradient(160deg, #334155, #0f172a)",
                color: "rgba(255,255,255,0.85)",
                fontWeight: 900,
                fontSize: geo.photoH * 0.36,
              }}
            >
              {initials(player.name)}
            </div>
          )}
          {streak > 0 ? (
            <div
              style={{
                position: "absolute",
                top: geo.cardW * 0.04,
                right: geo.cardW * 0.04,
                background: branding.accentColor,
                color: "#111",
                fontWeight: 900,
                fontSize: geo.subtitleSize,
                padding: `${geo.subtitleSize * 0.2}px ${geo.subtitleSize * 0.55}px`,
                borderRadius: 999,
              }}
            >
              {streak} {streak === 1 ? "WIN" : "WINS"}
            </div>
          ) : null}
        </div>
        <div
          style={{
            flex: 1,
            background: plate,
            color: branding.textColor,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            padding: `0 ${geo.cardW * 0.05}px`,
          }}
        >
          <div
            style={{
              fontWeight: 900,
              fontSize: geo.nameSize,
              lineHeight: 1.05,
              textTransform: "uppercase",
              letterSpacing: 0.5,
            }}
          >
            {player.name}
          </div>
          {player.subtitle ? (
            <div style={{ fontWeight: 600, fontSize: geo.subtitleSize, opacity: 0.8, marginTop: 4 }}>
              {player.subtitle}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
