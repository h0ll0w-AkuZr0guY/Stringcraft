import { Mp3Encoder } from "@breezystack/lamejs";

// The built-in guitar renderer writes mono PCM16 with a 44-byte WAV header.
self.onmessage = ({
  data: { data, start },
}: MessageEvent<{ data: ArrayBuffer; start: number }>) => {
  const header = new DataView(data);
  if (
    header.getUint16(22, true) !== 1 ||
    header.getUint16(34, true) !== 16 ||
    header.getUint32(36, false) !== 0x64617461
  )
    throw Error("Unsupported PCM");
  const rate = header.getUint32(24, true);
  const samples = new Int16Array(data, 44).subarray(Math.round(start * rate));
  const encoder = new Mp3Encoder(1, rate, 192);
  const chunks: ArrayBuffer[] = [];
  let peak = 1;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  const gain = Math.min(5, 28672 / peak);
  for (let i = 0; i < samples.length; i += 1152) {
    const block = samples.subarray(i, i + 1152);
    for (let j = 0; j < block.length; j++)
      block[j] = Math.round(block[j] * gain);
    chunks.push(Uint8Array.from(encoder.encodeBuffer(block)).buffer);
  }
  chunks.push(Uint8Array.from(encoder.flush()).buffer);
  self.postMessage(new Blob(chunks, { type: "audio/mpeg" }));
};
