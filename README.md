# Winner Stays On — automated editor

Raw interview in → finished **16:9 (YouTube)** and **9:16 (Instagram / TikTok)** videos out.

```bash
npm run process -- ~/Footage/interview-ep12.mp4
# → out/interview-ep12/interview-ep12-youtube-16x9.mp4
# → out/interview-ep12/interview-ep12-vertical-9x16.mp4
```

Or set it and forget it: **double-click `Winner Stays On.command`** (or run `npm run watch`) and drop
interviews into `inbox/`. Each one is edited and rendered automatically; on a Mac you get a notification
and the finished folder opens. Sources move to `inbox/done/` (or `inbox/failed/` with a log).

**Separate audio (lapel mic, Zoom recorder…)?** Add `--audio recording.wav`, or drop the audio file into
`inbox/` with the same name as the video (if only one video and one audio file are in the inbox, they're
paired anyway). It's synced to the camera's own sound automatically (to within a few milliseconds) and
used instead of it — for the transcript, the pause removal and the finished video. The camera must
record sound too, so there's something to sync against.

4K / HEVC / HDR phone footage is handled automatically: a light 1080p copy is made once for rendering.

## What it does

| Step | How |
|---|---|
| 1. Transcribe with timestamps | whisper.cpp runs locally (`medium.en`), primed with every name in your player library so names are spelled correctly. Output: `episodes/<slug>/transcript.txt` + `.json` (word-level timings). |
| 2. Find the rounds | Claude reads the transcript and returns each round: champion, challenger, who was picked, the quote, and when. Names are matched to your library (misspellings such as "Rees Penhallow" are handled). |
| 3. Tighten timings | Card entrances snap to the moment the challenger's name is spoken; decisions snap to the start of the answer. The "winner stays on" rule is enforced, with a warning if the analysis breaks it. |
| 4. Remove pauses | Cuts happen only where the **audio** is quiet, so laughs, "ohhh"s and reactions are never cut. Long pauses shrink to a natural 0.3 s beat; the pause right before a decision keeps 0.9 s for drama. Each cut gets a tiny audio fade and an alternating punch-in so jump cuts don't jar. |
| 5. Graphics | Both players' photos and names slide up from the bottom with a VS badge → the winner turns green ("STAYS ON" / "NEW CHAMPION") → the loser slides down off screen → the winner stays on their own side and the next challenger slides up into the empty side. Also: round labels, a win-streak badge, an intro sting and a "Final champion" outro. |
| 6. Sound | Subtle whoosh / pop / chime effects, generated into `public/sfx/` (replace them with your own files of the same name). |
| 7. Export | Renders both aspect ratios with Remotion. |

Every step is cached in `episodes/<slug>/`, so re-runs are quick.

## One-time setup

Needs Node 18+ and ffmpeg.

```bash
npm install
npm run setup                          # builds whisper.cpp + downloads the speech model (~1.5 GB)
export ANTHROPIC_API_KEY=sk-ant-...    # for round detection (or log in with `ant auth login`)
```

## Updating

```bash
npm run update
```

Downloads the latest version from GitHub. Your settings (`config/series.json`), photo library, episodes and
inbox are kept; new settings are added with their default values.

## Your player library

Put approved photos in `library/players/`. Any image is picked up automatically by its file name
(`Jonny Wilkinson.jpg` → "Jonny Wilkinson"). For nicknames and subtitles, generate and edit a manifest:

```bash
npm run library -- --init     # writes library/players/players.json from the images
npm run library               # list what will be matched
```

```json
{ "name": "Jonny Wilkinson", "aliases": ["Wilko"], "subtitle": "England · Fly-half", "image": "jonny-wilkinson.jpg" }
```

Only photos in this folder are ever used. **Missing players are filled in automatically from Wikipedia**:
when an interview names someone who isn't in the library, the editor downloads the photo from their
Wikipedia article, but only if it is freely licensed (Creative Commons BY / BY-SA, CC0 or public domain) on
Wikimedia Commons. It saves the photo into `library/players/` with its author and licence, so it's reused next time.
Every episode gets `episodes/<slug>/photo-credits.txt`. **Paste it into the video description**, because
those licences require the photographer to be credited.

```bash
npm run library -- --fetch "Ben Youngs" "Owen Farrell"   # add photos for players by hand
```

**Your own photos, screenshots and TikToks**: save the picture or video to your Mac, then:

```bash
npm run library -- --add "Ben Youngs" ~/Downloads/photo.jpg               # a photo or screenshot
npm run library -- --add "Ben Youngs" ~/Downloads/my-tiktok.mp4 --at 0:12  # a still from a video, 12 s in
```

That becomes the player's photo for every future episode, replacing any Wikipedia one.
To switch the downloading off, set `"photos": { "fetchMissing": false }` in `config/series.json`.

A player with no photo at all gets an initials card and a ⚠ in the review report. Use `--strict` to make
that stop the render instead.

## Checking and fixing an episode

Each run writes `episodes/<slug>/review.md`: rounds, winners, quotes, confidence and warnings.

```bash
npm run process -- interview.mp4 --review    # stop before rendering
# edit episodes/<slug>/episode.json if needed (times are in source-video seconds)
npm run studio -- --props=episodes/<slug>/episode.json   # preview live in the browser
npm run render -- <slug>                     # render both formats
npm run render -- <slug> --only 9x16         # or just one
```

Other options: `--audio file` (separate audio recording), `--audio-offset seconds` (set the audio sync by hand if the automatic match is wrong), `--slug name`, `--transcript file.json` (skip Whisper), `--analysis file.json` (skip Claude), `--force` (redo every step).

## The template (change once, applies to every episode)

`config/series.json` holds the reusable settings:

- **branding**: colours (winner green `#22C55E`), font (`fontFile` → a file in `public/fonts/`), toggles for the intro, outro, round labels and streaks
- **pauses**: how aggressive pause removal is (`maxPauseSec`, `keepPauseSec`, `dramaticPauseSec`, punch-in). Anything said before the first matchup is cut (`startAtFirstRound`). The first `openingSec` seconds (default 10) use the tighter `openingKeepPauseSec` / `openingDramaticPauseSec` so videos start snappily
- **photos.fetchMissing**: download freely licensed Wikipedia photos for players not in the library (default on)
- **reveal.delaySec**: how long after the interviewee starts giving their answer the winner turns green (default 0.8 s). Raise it if the graphic gives the answer away early, lower it if it lags. Changing it only needs `npm run render -- <slug>`, not a re-process.
- **sfx**: volume and which file plays for each event
- **formats**: sizes, and `focusX` for where to crop 16:9 footage to 9:16 (0.5 = centre)
- **transcription / analysis**: Whisper model and Claude model

The visual template is in `src/` (`RoundOverlay.tsx` holds the round animation, `PlayerCard.tsx` the card design).
Episodes that are already processed keep the settings they were built with; re-run `process` to apply new ones.

## Notes

- Round detection uses the Claude API (Claude Opus 5.5). Server-side fallback is enabled, so if the model declines a request it retries automatically on a fallback model. Each interview costs a few cents.
- If Remotion can't download its headless browser, set `BROWSER_EXECUTABLE=/path/to/chrome`.
- Remotion is free for individuals and companies of up to 3 people; larger companies need a [company license](https://www.remotion.dev/license).
- A long interview makes a long vertical video. Check each platform's length limit before uploading.
