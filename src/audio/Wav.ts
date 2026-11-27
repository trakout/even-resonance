// Read only RIFF headers. The returned blob is a slice of the caller's file.
export async function wavData(file: Blob) {
  const error = "Choose a 16 kHz mono PCM16 WAV";
  const tag = (buffer: ArrayBuffer, at: number) =>
    String.fromCharCode(...new Uint8Array(buffer, at, 4));
  const head = await file.slice(0, 12).arrayBuffer();
  if (file.size < 44 || tag(head, 0) !== "RIFF" || tag(head, 8) !== "WAVE")
    throw Error(error);
  let valid = false,
    pcm: Blob | undefined;
  for (let at = 12; at + 8 <= file.size; ) {
    const header = await file.slice(at, at + 24).arrayBuffer();
    const v = new DataView(header);
    const name = tag(header, 0),
      size = v.getUint32(4, true),
      start = at + 8;
    if (size > file.size - start) throw Error("Incomplete WAV file");
    if (name === "fmt " && size >= 16)
      valid =
        v.getUint16(8, true) === 1 &&
        v.getUint16(10, true) === 1 &&
        v.getUint32(12, true) === 16000 &&
        v.getUint16(22, true) === 16;
    if (name === "data") pcm = file.slice(start, start + size);
    if (valid && pcm?.size && pcm.size % 2 === 0) return pcm;
    at = start + size + (size % 2);
  }
  throw Error(error);
}
