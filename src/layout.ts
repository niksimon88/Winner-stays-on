import type { Layout } from "./types";

export type Geometry = {
  width: number;
  height: number;
  cardW: number;
  photoH: number;
  plateH: number;
  cardH: number;
  /** Top-left of the champion (left) and challenger (right) slots. */
  championX: number;
  challengerX: number;
  cardY: number;
  vsX: number;
  vsY: number;
  vsSize: number;
  nameSize: number;
  subtitleSize: number;
  roundLabelY: number;
  roundLabelSize: number;
};

export const getGeometry = (layout: Layout, width: number, height: number): Geometry => {
  if (layout === "portrait") {
    // Keep cards clear of the TikTok / Reels caption + button areas at the bottom.
    const cardW = Math.round(width * 0.37);
    const photoH = cardW;
    const plateH = Math.round(cardW * 0.3);
    const cardH = photoH + plateH;
    const margin = Math.round(width * 0.06);
    const cardY = Math.round(height * 0.56);
    return {
      width,
      height,
      cardW,
      photoH,
      plateH,
      cardH,
      championX: margin,
      challengerX: width - margin - cardW,
      cardY,
      vsX: width / 2,
      vsY: cardY + photoH / 2,
      vsSize: Math.round(width * 0.13),
      nameSize: Math.round(cardW * 0.105),
      subtitleSize: Math.round(cardW * 0.06),
      roundLabelY: Math.round(height * 0.12),
      roundLabelSize: Math.round(width * 0.075),
    };
  }
  const cardW = Math.round(width * 0.18);
  const photoH = cardW;
  const plateH = Math.round(cardW * 0.3);
  const cardH = photoH + plateH;
  const margin = Math.round(width * 0.035);
  const cardY = height - Math.round(height * 0.05) - cardH;
  return {
    width,
    height,
    cardW,
    photoH,
    plateH,
    cardH,
    championX: margin,
    challengerX: width - margin - cardW,
    cardY,
    vsX: width / 2,
    vsY: height - Math.round(height * 0.12),
    vsSize: Math.round(width * 0.055),
    nameSize: Math.round(cardW * 0.1),
    subtitleSize: Math.round(cardW * 0.058),
    roundLabelY: Math.round(height * 0.06),
    roundLabelSize: Math.round(width * 0.03),
  };
};
