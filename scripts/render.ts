/**
 * Re-render an episode after editing episodes/<slug>/episode.json.
 *   npm run render -- <slug> [--only 16x9|9x16]
 */
import path from "node:path";
import { ROOT } from "./lib/config";
import { renderEpisode } from "./lib/render";

const argv = process.argv.slice(2);
const slug = argv.find((a) => !a.startsWith("--"));
const onlyIdx = argv.indexOf("--only");
const only = onlyIdx >= 0 ? [argv[onlyIdx + 1] === "9x16" ? ("portrait" as const) : ("landscape" as const)] : undefined;
if (!slug) {
  console.error("Usage: npm run render -- <slug> [--only 16x9|9x16]");
  process.exit(1);
}
renderEpisode(slug, only).then(
  (outs) => console.log("\n✓ Done:\n" + outs.map((o) => "  " + path.relative(ROOT, o)).join("\n")),
  (err) => {
    console.error(`\n✗ ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  },
);
