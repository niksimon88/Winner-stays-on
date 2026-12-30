/**
 * Update the editor to the latest version on GitHub.
 *
 *   npm run update
 *
 * Your own files are never touched: config/series.json keeps every value you set (new
 * settings are added with their defaults), and library/, episodes/, inbox/, out/ and
 * public/ stay as they are.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./lib/config";

const REPO = "niksimon88/Winner-stays-on";
const BRANCH = "main";
const KEEP = [/^config\/series\.json$/, /^(library|episodes|inbox|out|public\/episodes|public\/library)\//, /\.zip$/, /^\.env$/];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Defaults' key order, your values wherever you have one, plus any keys only you have. */
const mergeConfig = (defaults: Obj, mine: Obj): Obj => {
  const out: Obj = {};
  for (const [k, v] of Object.entries(defaults)) {
    out[k] = k in mine ? (isObj(v) && isObj(mine[k]) ? mergeConfig(v, mine[k] as Obj) : mine[k]) : v;
  }
  for (const [k, v] of Object.entries(mine)) if (!(k in out)) out[k] = v;
  return out;
};

const walk = (dir: string, base = dir): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full, base) : [path.relative(base, full).split(path.sep).join("/")];
  });

const main = async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wso-update-"));
  try {
    console.log(`▸ Downloading the latest version from github.com/${REPO}`);
    const res = await fetch(`https://codeload.github.com/${REPO}/tar.gz/refs/heads/${BRANCH}`);
    if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
    const tarball = path.join(tmp, "latest.tar.gz");
    fs.writeFileSync(tarball, Buffer.from(await res.arrayBuffer()));
    const src = path.join(tmp, "src");
    fs.mkdirSync(src);
    execFileSync("tar", ["xzf", tarball, "-C", src, "--strip-components=1"]);

    const oldPkg = fs.readFileSync(path.join(ROOT, "package.json"), "utf8");
    let changed = 0;
    for (const rel of walk(src)) {
      if (KEEP.some((re) => re.test(rel))) continue;
      const from = path.join(src, rel);
      const to = path.join(ROOT, rel);
      const next = fs.readFileSync(from);
      if (fs.existsSync(to) && fs.readFileSync(to).equals(next)) continue;
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, next);
      fs.chmodSync(to, fs.statSync(from).mode);
      console.log(`  updated ${rel}`);
      changed++;
    }

    const cfgFile = path.join(ROOT, "config", "series.json");
    const defaults = JSON.parse(fs.readFileSync(path.join(src, "config", "series.json"), "utf8"));
    const mine = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, "utf8")) : {};
    const merged = JSON.stringify(mergeConfig(defaults, mine), null, 2) + "\n";
    if (!fs.existsSync(cfgFile) || fs.readFileSync(cfgFile, "utf8") !== merged) {
      fs.writeFileSync(cfgFile, merged);
      console.log("  added new settings to config/series.json (your values kept)");
      changed++;
    }

    if (fs.readFileSync(path.join(ROOT, "package.json"), "utf8") !== oldPkg) {
      console.log("▸ Installing new dependencies");
      execFileSync("npm", ["install"], { cwd: ROOT, stdio: "inherit" });
    }
    console.log(changed ? "\nUPDATE INSTALLED" : "\nAlready up to date.");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};

main().catch((err) => {
  console.error(`\n✗ Update failed: ${err.message}`);
  process.exit(1);
});
