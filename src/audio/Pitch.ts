// Three short YIN estimates at each end of a solo window. Only report a
// movement if both voiced groups have agreeing pitch estimates.
function pitch(audio: Float32Array, start: number) {
  const size = 320,
    diff = new Float64Array(229);
  let running = 0;
  for (let lag = 1; lag < diff.length; lag++) {
    let sum = 0;
    for (let i = 0; i < size; i++) {
      const delta = audio[start + i] - audio[start + i + lag];
      sum += delta * delta;
    }
    running += sum;
    diff[lag] = running ? (sum * lag) / running : 1;
  }
  for (let lag = 35; lag < diff.length - 1; lag++) {
    if (diff[lag] < 0.14) {
      while (lag + 1 < diff.length && diff[lag + 1] < diff[lag]) lag++;
      return 16000 / lag;
    }
  }
  return 0;
}
export function pitchMovement(audio: Float32Array) {
  if (audio.length < 4000) return null;
  const group = (start: number) => {
    const values = [0, 640, 1280]
      .map((n) => pitch(audio, start + n))
      .filter(Boolean)
      .sort((a, b) => a - b);
    return values.length >= 2 && values.at(-1)! / values[0] < 1.2
      ? values[1]
      : null;
  };
  const first = group(0),
    last = group(audio.length - 2000);
  return first && last ? 12 * Math.log2(last / first) : null;
}
