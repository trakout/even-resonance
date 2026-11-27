// Offsets always count samples in the original 16 kHz stream.
export const RATE = 16000;
export const STEP = 1600;
export const WINDOW = 2 * RATE;
export const HOP = RATE / 2;

export class Ring {
  private data: Float32Array;
  end = 0;
  constructor(capacity: number) {
    this.data = new Float32Array(capacity);
  }
  appendOne(sample: number) {
    this.data[this.end % this.data.length] = sample;
    this.end++;
  }
  append(input: Float32Array) {
    if (input.length >= this.data.length) {
      this.end += input.length - this.data.length;
      input = input.subarray(-this.data.length);
    }
    const at = this.end % this.data.length;
    const first = Math.min(input.length, this.data.length - at);
    this.data.set(input.subarray(0, first), at);
    this.data.set(input.subarray(first), 0);
    this.end += input.length;
  }
  slice(start: number, end: number) {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < Math.max(0, this.end - this.data.length) ||
      end > this.end ||
      end < start
    ) {
      throw new Error("Audio window expired");
    }
    const result = new Float32Array(end - start);
    const at = start % this.data.length;
    const first = Math.min(result.length, this.data.length - at);
    result.set(this.data.subarray(at, at + first));
    result.set(this.data.subarray(0, result.length - first), first);
    return result;
  }
}

export function decodePCM(bytes: Uint8Array) {
  if (bytes.byteLength % 2) throw new Error("Incomplete PCM sample");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Float32Array.from(
    { length: bytes.byteLength / 2 },
    (_, i) => view.getInt16(i * 2, true) / 32768,
  );
}

export function audible(audio: Float32Array) {
  let power = 0;
  for (const v of audio) power += v * v;
  return power > audio.length * 0.00001585; // -48 dBFS, a silence gate before SER.
}
