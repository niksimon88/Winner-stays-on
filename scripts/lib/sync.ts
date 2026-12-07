import fs from "node:fs";

/**
 * Lines up a separate audio recording (lapel mic, Zoom recorder, phone…) with the camera's own sound.
 * Both are reduced to an "onset" curve (where the sound gets louder, every 5 ms) and cross-correlated,
 * so it works even though the two microphones sound very different.
 */

const HOP_SEC = 0.005;

const readPcm16 = (wavPath: string) => {
  const buf = fs.readFileSync(wavPath);
  let off = 12;
  let dataStart = 44;
  let dataLen = buf.length - 44;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "data") {
      dataStart = off + 8;
      dataLen = Math.min(size, buf.length - dataStart);
      break;
    }
    off += 8 + size + (size % 2);
  }
  return { buf, dataStart, samples: Math.floor(dataLen / 2), sampleRate: buf.readUInt32LE(24) };
};

/** Positive change in log energy per hop, zero-mean and unit-variance. */
const onsetCurve = (wavPath: string): Float64Array => {
  const { buf, dataStart, samples, sampleRate } = readPcm16(wavPath);
  const hop = Math.round(sampleRate * HOP_SEC);
  const n = Math.floor(samples / hop);
  const loud = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const base = dataStart + i * hop * 2;
    for (let j = 0; j < hop; j++) {
      const v = buf.readInt16LE(base + j * 2) / 32768;
      s += v * v;
    }
    loud[i] = Math.log10(s / hop + 1e-9);
  }
  const on = new Float64Array(n);
  for (let i = 1; i < n; i++) on[i] = Math.max(0, loud[i] - loud[i - 1]);
  let mean = 0;
  for (const v of on) mean += v;
  mean /= n || 1;
  let sd = 0;
  for (const v of on) sd += (v - mean) ** 2;
  sd = Math.sqrt(sd / (n || 1)) || 1;
  for (let i = 0; i < n; i++) on[i] = (on[i] - mean) / sd;
  return on;
};

/** In-place iterative radix-2 FFT. */
const fft = (re: Float64Array, im: Float64Array, inverse: boolean) => {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const ai = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j + len / 2] = re[i + j] - ar;
        im[i + j + len / 2] = im[i + j] - ai;
        re[i + j] += ar;
        im[i + j] += ai;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) (re[i] /= n), (im[i] /= n);
};

export type SyncResult = {
  /** Seconds into the separate audio file that line up with second 0 of the video. Negative = audio started after the camera. */
  offsetSec: number;
  /** Peak strength relative to the next-best match. Above ~1.5 is a confident match. */
  confidence: number;
};

export const findAudioOffset = (cameraWav: string, externalWav: string): SyncResult => {
  const cam = onsetCurve(cameraWav);
  const ext = onsetCurve(externalWav);
  let size = 1;
  while (size < cam.length + ext.length) size <<= 1;
  const ar = new Float64Array(size), ai = new Float64Array(size);
  const br = new Float64Array(size), bi = new Float64Array(size);
  ar.set(cam);
  br.set(ext);
  fft(ar, ai, false);
  fft(br, bi, false);
  // corr[k] = Σ cam[i] · ext[i + k]
  for (let i = 0; i < size; i++) {
    const r = ar[i] * br[i] + ai[i] * bi[i];
    const im = ar[i] * bi[i] - ai[i] * br[i];
    ar[i] = r;
    ai[i] = im;
  }
  fft(ar, ai, true);
  const lagOf = (k: number) => (k > size / 2 ? k - size : k);
  let best = 0;
  for (let k = 1; k < size; k++) if (ar[k] > ar[best]) best = k;
  // Next-best peak at least 0.5 s away, for a confidence score.
  const guard = Math.round(0.5 / HOP_SEC);
  let second = -Infinity;
  for (let k = 0; k < size; k++) {
    const d = Math.abs(lagOf(k) - lagOf(best));
    if (d > guard && ar[k] > second) second = ar[k];
  }
  // Sub-hop precision from a parabola through the peak.
  const y0 = ar[(best - 1 + size) % size], y1 = ar[best], y2 = ar[(best + 1) % size];
  const denom = y0 - 2 * y1 + y2;
  const frac = denom !== 0 ? (0.5 * (y0 - y2)) / denom : 0;
  return {
    offsetSec: (lagOf(best) + frac) * HOP_SEC,
    confidence: second > 0 ? y1 / second : 99,
  };
};
