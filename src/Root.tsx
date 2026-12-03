import React from "react";
import { Composition } from "remotion";
import { WinnerStaysOn, calculateMetadata } from "./WinnerStaysOn";
import type { CompositionProps, Episode } from "./types";
import series from "../config/series.json";
import placeholder from "./placeholder-episode.json";

// In Studio, load a real episode with:
//   npm run studio -- --props=episodes/<slug>/episode.json
const episode = placeholder as unknown as Episode;
const land = series.formats.landscape;
const port = series.formats.portrait;

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="WinnerStaysOn-16x9"
      component={WinnerStaysOn}
      width={land.width}
      height={land.height}
      fps={episode.fps}
      durationInFrames={300}
      defaultProps={{ episode, layout: "landscape" } satisfies CompositionProps}
      calculateMetadata={calculateMetadata}
    />
    <Composition
      id="WinnerStaysOn-9x16"
      component={WinnerStaysOn}
      width={port.width}
      height={port.height}
      fps={episode.fps}
      durationInFrames={300}
      defaultProps={{ episode, layout: "portrait" } satisfies CompositionProps}
      calculateMetadata={calculateMetadata}
    />
  </>
);
