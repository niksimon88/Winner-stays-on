// Shared data model. The pipeline writes an Episode to episodes/<slug>/episode.json;
// the Remotion template renders it. Every time is in SOURCE-video seconds — the
// template maps them onto the edited (pauses-removed) timeline itself.

export type PlayerRef = {
  /** Library id, or null if the player is not in the approved library. */
  id: string | null;
  name: string;
  /** Optional second line, e.g. "England · Fly-half". */
  subtitle?: string | null;
  /** Path relative to /public, e.g. "library/jonny-wilkinson.jpg"; null → placeholder. */
  image: string | null;
};

export type Round = {
  index: number;
  champion: PlayerRef;
  challenger: PlayerRef;
  /** When the matchup is put to the interviewee (cards appear). */
  introAt: number;
  /** When the interviewee commits to a choice (winner turns green). */
  decisionAt: number;
  winner: "champion" | "challenger";
  /** Short paraphrase of the interviewee's reasoning (for review only). */
  reason?: string | null;
  confidence?: number | null;
};

export type Segment = { start: number; end: number };

export type Branding = {
  fontFamily: string;
  fontFile: string | null;
  winnerColor: string;
  accentColor: string;
  cardColor: string;
  textColor: string;
  showIntroSting: boolean;
  showOutro: boolean;
  showRoundLabel: boolean;
  showStreak: boolean;
  /** "STAYS ON" / "NEW CHAMPION" tag above the winner. */
  showResultTag?: boolean;
};

export type SfxConfig = {
  enabled: boolean;
  volume: number;
  enter: string;
  vs: string;
  winner: string;
  loserExit: string;
  round: string;
};

export type Episode = {
  slug: string;
  seriesName: string;
  /** Source video, relative to /public. */
  video: string;
  fps: number;
  sourceWidth: number;
  sourceHeight: number;
  sourceDurationSec: number;
  /** Parts of the source to keep, in order (pause removal). */
  segments: Segment[];
  rounds: Round[];
  branding: Branding;
  sfx: SfxConfig;
  audioFadeFrames: number;
  punchInOnCuts: boolean;
  punchInScale: number;
  /** Seconds (in the edited video) between decisionAt and the winner reveal. */
  revealDelaySec?: number;
  /** Loudness of the interview voice (LUFS); sound effects are scaled to sit under it. */
  voiceLufs?: number;
  /** Horizontal focus point (0–1) used when cropping 16:9 footage to 9:16. */
  portraitFocusX: number;
};

export type Layout = "landscape" | "portrait";

export type CompositionProps = { episode: Episode; layout: Layout };
