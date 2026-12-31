import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { SeriesConfig } from "./config";
import type { LibraryPlayer } from "./library";
import { transcriptToText, type Transcript } from "./transcribe";

/**
 * Reads the timestamped transcript and works out each round of Winner Stays On:
 * who the two players are, which one the interviewee picks, and when.
 */

const PlayerSchema = z.object({
  spoken_name: z.string(),
  library_id: z.string().nullable(),
});

export const AnalysisSchema = z.object({
  interviewee: z.string().nullable(),
  rounds: z.array(
    z.object({
      index: z.number().int(),
      champion: PlayerSchema,
      challenger: PlayerSchema,
      intro_time: z.number(),
      decision_time: z.number(),
      winner: z.enum(["champion", "challenger"]),
      decision_quote: z.string(),
      reason: z.string(),
      confidence: z.number(),
    }),
  ),
  notes: z.string(),
  /** Times were checked by hand: use them exactly, without snapping to the transcript. */
  exact_times: z.boolean().optional(),
  /** Where the edit starts (seconds), if set by hand. */
  start_time: z.number().optional(),
});
export type Analysis = z.infer<typeof AnalysisSchema>;

const nullableString = { anyOf: [{ type: "string" }, { type: "null" }] };
const playerJson = {
  type: "object",
  properties: { spoken_name: { type: "string" }, library_id: nullableString },
  required: ["spoken_name", "library_id"],
  additionalProperties: false,
};
const JSON_SCHEMA = {
  type: "object",
  properties: {
    interviewee: nullableString,
    rounds: {
      type: "array",
      items: {
        type: "object",
        properties: {
          index: { type: "integer" },
          champion: playerJson,
          challenger: playerJson,
          intro_time: { type: "number" },
          decision_time: { type: "number" },
          winner: { type: "string", enum: ["champion", "challenger"] },
          decision_quote: { type: "string" },
          reason: { type: "string" },
          confidence: { type: "number" },
        },
        required: [
          "index",
          "champion",
          "challenger",
          "intro_time",
          "decision_time",
          "winner",
          "decision_quote",
          "reason",
          "confidence",
        ],
        additionalProperties: false,
      },
    },
    notes: { type: "string" },
  },
  required: ["interviewee", "rounds", "notes"],
  additionalProperties: false,
};

const SYSTEM = `You analyse raw interview transcripts for "Winner Stays On", a rugby YouTube series. You are building the edit decision list that drives on-screen graphics, so timestamps and names must be exact.

How the format works:
- The interviewer offers the interviewee a choice between two rugby players (e.g. "Jonny Wilkinson or Dan Carter?").
- The interviewee picks one, often explaining why. The picked player is the winner and stays on.
- The interviewer then introduces a new challenger against the winner. This repeats.
- So round 1 has two new players; in every later round the champion is the previous round's winner and only the challenger is new.

What to return for each round:
- champion: the player who was already "on" (for round 1, the first player named in the matchup). challenger: the new player.
- intro_time: the transcript time (seconds) at which the matchup is put to the interviewee — when the new challenger's name is first said in that question. Graphics appear here.
- decision_time: the time the interviewee first clearly commits to a choice (the start of that utterance, not the end of their explanation). If they hesitate and then change their mind, use the final choice and the time they commit to it.
- winner: "champion" or "challenger".
- decision_quote: the interviewee's words that commit to the choice, copied from the transcript.
- reason: one short sentence paraphrasing their reasoning.
- confidence: 0–1, how sure you are of names, winner and timing together.

Names:
- Speech-to-text often misspells names ("Johnny Wilkinsen", "Bowden Barrett"). Use rugby knowledge and the roster to work out who was meant.
- library_id must be an id copied exactly from the roster when the player is in it; otherwise null, with spoken_name as the correct spelling of the player's full name.
- Players mentioned only in passing (in an explanation, an anecdote, a comparison) are not part of a round.

If something is ambiguous (a skipped round, an unclear choice), make the best call, lower the confidence, and explain in notes. Rounds must be in chronological order, indexed from 1.`;

export const analyseTranscript = async (
  cfg: SeriesConfig,
  transcript: Transcript,
  library: LibraryPlayer[],
): Promise<Analysis> => {
  const client = new Anthropic();
  const roster = library.length
    ? library.map((p) => `${p.id} | ${p.name}${p.aliases.length ? ` | aka ${p.aliases.join(", ")}` : ""}`).join("\n")
    : "(empty: no players in the library yet)";

  const stream = client.beta.messages.stream({
    model: cfg.analysis.model,
    max_tokens: 64000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: cfg.analysis.effort, format: { type: "json_schema", schema: JSON_SCHEMA } },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: `<roster>\nid | name | aliases\n${roster}\n</roster>\n\n<transcript>\n${transcriptToText(transcript)}\n</transcript>\n\nIdentify every round.`,
      },
    ],
  });
  const msg = await stream.finalMessage();

  if (msg.stop_reason === "refusal") {
    throw new Error(`Analysis was declined by the model (${msg.stop_details?.category ?? "no category"}).`);
  }
  if (msg.stop_reason === "max_tokens") throw new Error("Analysis ran out of output tokens.");
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return AnalysisSchema.parse(JSON.parse(text));
};
