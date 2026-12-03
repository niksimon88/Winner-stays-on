import type { Segment } from "./types";

export type FrameSegment = {
  /** First source frame of the segment. */
  sourceFrom: number;
  /** First output frame of the segment. */
  outFrom: number;
  durationInFrames: number;
  start: number;
  end: number;
};

/** Turn kept source ranges (seconds) into frame-accurate output ranges. */
export const buildFrameSegments = (segments: Segment[], fps: number): FrameSegment[] => {
  const out: FrameSegment[] = [];
  let cursor = 0;
  for (const s of segments) {
    const sourceFrom = Math.round(s.start * fps);
    const sourceTo = Math.round(s.end * fps);
    const durationInFrames = sourceTo - sourceFrom;
    if (durationInFrames <= 0) continue;
    out.push({ sourceFrom, outFrom: cursor, durationInFrames, start: s.start, end: s.end });
    cursor += durationInFrames;
  }
  return out;
};

export const totalFrames = (segs: FrameSegment[]) =>
  segs.length ? segs[segs.length - 1].outFrom + segs[segs.length - 1].durationInFrames : 1;

/**
 * Map a source time (seconds) to an output frame. Times that fall inside a removed
 * pause snap to the start of the next kept segment.
 */
export const sourceToOutputFrame = (t: number, segs: FrameSegment[], fps: number): number => {
  const f = Math.round(t * fps);
  for (const s of segs) {
    if (f < s.sourceFrom) return s.outFrom;
    if (f < s.sourceFrom + s.durationInFrames) return s.outFrom + (f - s.sourceFrom);
  }
  return totalFrames(segs) - 1;
};
