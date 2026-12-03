/**
 * Generates the default subtle sound effects into public/sfx/.
 * Existing files are never overwritten — drop your own WAV/MP3s in with the same
 * names (or point config/series.json → sfx at them) to change the sound.
 */
import fs from "node:fs";
import path from "node:path";
import { PUBLIC_DIR } from "./lib/config";

const SR = 44100;

const writeWav = (file: string, samples: Float32Array) => {
  const data = Buffer.alloc(samples.length * 2);
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  const gain = peak > 0 ? 0.8 / peak : 1;
  samples.forEach((s, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s * gain)) * 32767), i * 2));
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
};

// Deterministic noise so regenerated files are identical.
let seed = 1234567;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32 - 0.5;
};

/** Filtered-noise sweep (state-variable band-pass). */
const whoosh = (dur: number, f0: number, f1: number, attack: number) => {
  const n = Math.round(dur * SR);
  const out = new Float32Array(n);
  let low = 0;
  let band = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const fc = f0 * Math.pow(f1 / f0, t);
    const f = 2 * Math.sin((Math.PI * fc) / SR);
    const q = 0.35;
    const x = rand();
    low += f * band;
    const high = x - low - q * band;
    band += f * high;
    const env = t < attack ? Math.sin((t / attack) * (Math.PI / 2)) ** 2 : Math.cos(((t - attack) / (1 - attack)) * (Math.PI / 2)) ** 2;
    out[i] = band * env;
  }
  return out;
};

const bell = (freqs: [number, number][], dur: number, decay: number, delay = 0) => {
  const n = Math.round((dur + delay) * SR);
  const out = new Float32Array(n);
  const d0 = Math.round(delay * SR);
  for (let i = d0; i < n; i++) {
    const t = (i - d0) / SR;
    const env = Math.exp(-t / decay) * Math.min(1, t / 0.004);
    let s = 0;
    for (const [f, a] of freqs) s += a * Math.sin(2 * Math.PI * f * t) * Math.exp(-t * (f / 4000));
    out[i] = s * env;
  }
  return out;
};

const mix = (...parts: Float32Array[]) => {
  const n = Math.max(...parts.map((p) => p.length));
  const out = new Float32Array(n);
  for (const p of parts) p.forEach((v, i) => (out[i] += v));
  return out;
};

const pop = () => {
  const dur = 0.22;
  const n = Math.round(dur * SR);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = 90 + 200 * Math.exp(-t * 30);
    phase += (2 * Math.PI * f) / SR;
    out[i] = Math.sin(phase) * Math.exp(-t * 18) + (i < 200 ? rand() * Math.exp(-i / 40) * 0.6 : 0);
  }
  return out;
};

const note = (f: number): [number, number][] => [
  [f, 1],
  [f * 2, 0.35],
  [f * 3.01, 0.15],
];

export const SFX: Record<string, () => Float32Array> = {
  "whoosh-in.wav": () => whoosh(0.45, 350, 3200, 0.7),
  "whoosh-out.wav": () => whoosh(0.4, 2800, 300, 0.25),
  "pop.wav": pop,
  // Major third, soft and short: "winner".
  "win-chime.wav": () => mix(bell(note(1046.5), 0.9, 0.35), bell(note(1318.5), 0.9, 0.4, 0.07)),
  // Rising triad for the final champion reveal.
  "tick.wav": () =>
    mix(bell(note(784), 1.0, 0.3), bell(note(987.8), 1.0, 0.3, 0.09), bell(note(1174.7), 1.0, 0.45, 0.18)),
};

export const ensureSfx = (force = false) => {
  const dir = path.join(PUBLIC_DIR, "sfx");
  fs.mkdirSync(dir, { recursive: true });
  const made: string[] = [];
  for (const [name, gen] of Object.entries(SFX)) {
    const file = path.join(dir, name);
    if (fs.existsSync(file) && !force) continue;
    writeWav(file, gen());
    made.push(name);
  }
  return made;
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const made = ensureSfx(process.argv.includes("--force"));
  console.log(made.length ? `Generated: ${made.join(", ")}` : "All sound effects already exist (use --force to regenerate).");
}
