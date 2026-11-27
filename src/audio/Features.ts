import { Ring } from "./Audio.ts";

// Match the exporter's streaming reference: centered 256-point STFT, periodic
// 200-sample Hann, Slaney-normalized mel power, cumulative mean, ±7 frames.
const N = 256,
  MEL = 23;
const win = Float64Array.from({ length: N }, (_, i) =>
  i >= 28 && i < 228 ? 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - 28)) / 200) : 0,
);
const melStep = Math.log(6.4) / 27;
const maxMel = 15 + Math.log(4) / melStep;
const edges = Array.from({ length: MEL + 2 }, (_, i) => {
  const m = (i * maxMel) / (MEL + 1);
  return m < 15 ? m * (200 / 3) : 1000 * Math.exp((m - 15) * melStep);
});
const filters = Array.from({ length: MEL }, (_, m) =>
  Float64Array.from({ length: 129 }, (_, k) => {
    const hz = (8000 * k) / N,
      [a, b, c] = edges.slice(m, m + 3);
    return (
      (2 / (c - a)) *
      Math.max(0, Math.min((hz - a) / (b - a), (c - hz) / (c - b)))
    );
  }),
);

function spectrum(samples: Float32Array) {
  const real = new Float64Array(N),
    imag = new Float64Array(N);
  for (let i = 0, j = 0; i < N; i++) {
    real[j] = samples[i] * win[i];
    let bit = N >> 1;
    while (bit && j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
  }
  for (let len = 2; len <= N; len *= 2) {
    for (let j = 0; j < len / 2; j++) {
      const angle = (-2 * Math.PI * j) / len,
        c = Math.cos(angle),
        s = Math.sin(angle);
      for (let i = j; i < N; i += len) {
        const k = i + len / 2,
          r = c * real[k] - s * imag[k],
          v = s * real[k] + c * imag[k];
        real[k] = real[i] - r;
        imag[k] = imag[i] - v;
        real[i] += r;
        imag[i] += v;
      }
    }
  }
  return real.subarray(0, 129).map((v, k) => v * v + imag[k] * imag[k]);
}

// Symmetric half-band low pass before decimation. Retain the 15-sample
// lookahead across callbacks so output sample zero still refers to input zero.
const fir = Float64Array.from({ length: 31 }, (_, i) => {
  const t = i - 15;
  return (
    (t ? Math.sin((Math.PI * t) / 2) / (Math.PI * t) : 0.5) *
    (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / 30))
  );
});
const gain = fir.reduce((a, b) => a + b, 0);
export class Features {
  private delay = new Float32Array(31);
  private inputCount = 0;
  private audio = new Ring(1024);
  private stft = 0;
  private center = 0;
  private sums = new Float64Array(MEL);
  private frames = new Map<number, Float32Array>();
  push(input: Float32Array): Float32Array[] {
    const out: Float32Array[] = [];
    for (const sample of input) {
      const index = this.inputCount++;
      this.delay[index % 31] = sample;
      if (index < 15 || (index - 15) % 2) continue;
      let v = 0;
      for (let j = 0; j < 31; j++)
        v += this.delay[(index + 31 - j) % 31] * fir[j];
      this.audio.appendOne(v / gain);
      if (this.audio.end < this.stft * 80 + 128) continue;
      const start = this.stft * 80 - 128;
      const fft = new Float32Array(N);
      fft.set(
        this.audio.slice(Math.max(0, start), start + N),
        Math.max(0, -start),
      );
      const power = spectrum(fft);
      const frame = new Float32Array(MEL);
      for (let m = 0; m < MEL; m++) {
        let energy = 0;
        for (let k = 0; k < power.length; k++)
          energy += power[k] * filters[m][k];
        const log = Math.log10(Math.max(1e-10, energy));
        this.sums[m] += log;
        frame[m] = log - this.sums[m] / (this.stft + 1);
      }
      this.frames.set(this.stft++, frame);
      if (this.stft <= this.center + 7) continue;
      const joined = new Float32Array(15 * MEL);
      for (let d = -7; d <= 7; d++) {
        const source = this.frames.get(this.center + d);
        if (source) joined.set(source, (d + 7) * MEL);
      }
      out.push(joined);
      this.center += 10;
      for (const key of this.frames.keys())
        if (key < this.center - 7) this.frames.delete(key);
    }
    return out;
  }
}
