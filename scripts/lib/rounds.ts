import type { Analysis } from "./analyse";
import { matchPlayer, nameTokens, toPlayerRef, type LibraryPlayer } from "./library";
import type { Word } from "./transcribe";
import type { PlayerRef, Round } from "../../src/types";
import { fmtTime } from "./config";

const normWord = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]/g, "");

/** Levenshtein distance ≤ 1 for longer names catches most speech-to-text misspellings. */
const close = (a: string, b: string) => {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length] <= 1;
};

/** Snap an approximate time to the moment a player's name is actually spoken nearby. */
const snapToName = (words: Word[], t: number, player: PlayerRef, lib: LibraryPlayer | null, window: [number, number]) => {
  const tokens = nameTokens(lib ?? { name: player.name }).map(normWord);
  const hits = words.filter(
    (w) => w.start >= t + window[0] && w.start <= t + window[1] && tokens.some((tok) => close(normWord(w.text), tok)),
  );
  if (!hits.length) return null;
  hits.sort((a, b) => Math.abs(a.start - t) - Math.abs(b.start - t));
  // Walk back over the rest of the name ("Rhys" before "Penhallow") so the card lands on the first name.
  const parts = (lib?.name ?? player.name).split(/[\s-]+/).map(normWord).filter(Boolean);
  let i = words.indexOf(hits[0]);
  while (i > 0 && hits[0].start - words[i - 1].start < 1.2 && parts.some((p) => close(normWord(words[i - 1].text), p))) i--;
  return words[i].start;
};

/** Snap to the start of the nearest word so a decision never lands mid-silence. */
const snapToWordStart = (words: Word[], t: number, maxShift = 1.0) => {
  let best: number | null = null;
  for (const w of words) {
    if (Math.abs(w.start - t) <= maxShift && (best === null || Math.abs(w.start - t) < Math.abs(best - t))) best = w.start;
  }
  return best ?? t;
};

const same = (a: PlayerRef, b: PlayerRef) => (a.id && b.id ? a.id === b.id : a.name.toLowerCase() === b.name.toLowerCase());

export type RoundsResult = { rounds: Round[]; warnings: string[] };

export const buildRounds = (analysis: Analysis, library: LibraryPlayer[], words: Word[]): RoundsResult => {
  const warnings: string[] = [];
  const rounds: Round[] = [];
  const sorted = [...analysis.rounds].sort((a, b) => a.intro_time - b.intro_time);

  sorted.forEach((r, i) => {
    const champLib = matchPlayer(library, r.champion.library_id, r.champion.spoken_name);
    const chalLib = matchPlayer(library, r.challenger.library_id, r.challenger.spoken_name);
    let champion = toPlayerRef(champLib, r.champion.spoken_name);
    const challenger = toPlayerRef(chalLib, r.challenger.spoken_name);
    const index = i + 1;

    // Winner stays on: the champion must be the previous winner.
    const prev = rounds[i - 1];
    if (prev) {
      const prevWinner = prev.winner === "champion" ? prev.champion : prev.challenger;
      if (!same(prevWinner, champion)) {
        warnings.push(
          `Round ${index}: champion "${champion.name}" isn't the previous winner "${prevWinner.name}" — used ${prevWinner.name}.`,
        );
        champion = prevWinner;
      }
    }

    // exact_times: the times were checked by hand; use them as given (no snapping to the transcript).
    const exact = analysis.exact_times === true;
    const introSnap = exact ? null : snapToName(words, r.intro_time, challenger, chalLib, [-4, 4]);
    const introAt = Math.max(0, (introSnap ?? r.intro_time) - 0.15);
    let decisionAt = exact ? r.decision_time : snapToWordStart(words, r.decision_time);
    if (decisionAt <= introAt + 0.8) {
      warnings.push(`Round ${index}: decision (${fmtTime(decisionAt)}) is right on top of the intro — check timing.`);
      decisionAt = introAt + 0.8;
    }
    if (r.confidence < 0.7) warnings.push(`Round ${index}: low confidence (${r.confidence.toFixed(2)}) — please review.`);
    for (const p of [champion, challenger]) {
      if (!p.image) warnings.push(`Round ${index}: no approved photo for "${p.name}" — showing an initials placeholder.`);
    }
    rounds.push({
      index,
      champion,
      challenger,
      introAt: +introAt.toFixed(2),
      decisionAt: +decisionAt.toFixed(2),
      winner: r.winner,
      reason: `${r.reason} — "${r.decision_quote}"`,
      confidence: r.confidence,
    });
  });

  for (let i = 1; i < rounds.length; i++) {
    if (rounds[i].introAt <= rounds[i - 1].decisionAt) {
      warnings.push(`Round ${i + 1} starts before round ${i} is decided — check timings.`);
    }
  }
  return { rounds, warnings: [...new Set(warnings)] };
};

export const reviewMarkdown = (opts: {
  slug: string;
  rounds: Round[];
  warnings: string[];
  notes: string;
  removedSec: number;
  cuts: number;
  sourceDurationSec: number;
}) => {
  const { slug, rounds, warnings, notes, removedSec, cuts, sourceDurationSec } = opts;
  const name = (p: PlayerRef) => `${p.name}${p.image ? "" : " ⚠"}`;
  const lines = [
    `# Review — ${slug}`,
    "",
    `Source ${fmtTime(sourceDurationSec)} → edited ${fmtTime(sourceDurationSec - removedSec)} (${cuts} pauses tightened, ${removedSec.toFixed(1)}s removed).`,
    "",
    "| # | Champion | Challenger | Winner | Intro | Decision | Conf. |",
    "|---|---|---|---|---|---|---|",
    ...rounds.map(
      (r) =>
        `| ${r.index} | ${name(r.champion)} | ${name(r.challenger)} | **${(r.winner === "champion" ? r.champion : r.challenger).name}** | ${fmtTime(r.introAt)} | ${fmtTime(r.decisionAt)} | ${(r.confidence ?? 1).toFixed(2)} |`,
    ),
    "",
    "## Reasons",
    ...rounds.map((r) => `${r.index}. ${r.reason ?? ""}`),
    "",
    "## Warnings",
    ...(warnings.length ? warnings.map((w) => `- ${w}`) : ["- None"]),
    "",
    ...(notes ? ["## Analysis notes", notes, ""] : []),
    "To fix anything: edit `episode.json` in this folder (times are in source-video seconds), then run",
    `\`npm run render -- ${slug}\`.`,
    "",
  ];
  return lines.join("\n");
};
