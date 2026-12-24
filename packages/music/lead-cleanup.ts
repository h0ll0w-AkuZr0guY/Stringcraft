import type { NoteEvent } from "../contracts";

export type LeadCleanup = {
  enabled?: boolean;
  audio?: Pick<AudioBuffer, "sampleRate" | "getChannelData">;
  offset?: number;
  onFiltered?: (count: number) => void;
};

// Compare the energy at the detected fundamental with the whole frame.
// The recurrence only measures one frequency. Audio stays in the host.
export function pitchedTail(n: NoteEvent, input: LeadCleanup) {
  if (!input.audio) return undefined;
  const pcm = input.audio.getChannelData(0),
    sr = input.audio.sampleRate;
  const length = Math.round(sr * 0.036);
  const onset = Math.round((n.start + (input.offset ?? 0)) * sr);
  const w = (2 * Math.PI * 440 * 2 ** ((n.pitch.midi - 69) / 12)) / sr;
  const coeff = 2 * Math.cos(w);
  const late = Math.round(Math.min(0.14, n.duration * 0.66) * sr);
  if (onset < 0 || onset + late + length > pcm.length) return undefined;
  function frame(start: number) {
    let a = 0,
      b = 0,
      energy = 0;
    for (let i = start; i < start + length; i++) {
      const x = pcm[i],
        next = x + coeff * a - b;
      b = a;
      a = next;
      energy += x * x;
    }
    const tone = Math.max(0, (2 * (a * a + b * b - coeff * a * b)) / length);
    return { energy, tone, ratio: tone / Math.max(1e-12, energy) };
  }
  const head = frame(onset),
    mid = frame(onset + Math.round(late / 2)),
    tail = frame(onset + late);
  if (Math.max(head.energy, mid.energy, tail.energy) < 1e-7) return undefined;
  const stable =
    mid.ratio > 0.055 && tail.ratio > 0.045 && tail.tone > head.tone * 0.035;
  const impulse =
    head.energy > tail.energy * 7 && tail.tone < head.energy * 0.006;
  return { stable, impulse, weak: mid.ratio < 0.025 && tail.ratio < 0.025 };
}

/** Only project probable short non-tonal attacks out of the proposed lead.
 * Never mutate detector output, hand edits, bass or harmony evidence. */
export function cleanLead(notes: NoteEvent[], input: LeadCleanup = {}) {
  if (input.enabled === false || notes.length < 3) return notes;
  const sorted = notes.slice().sort((a, b) => a.start - b.start);
  const reject = new Set<NoteEvent>();
  let lo = 0,
    hi = 0;
  for (const n of sorted) {
    const pitch = n.pitch.midi;
    if (
      n.source !== "detected" ||
      n.locked ||
      pitch < 60 ||
      n.duration > 0.38 ||
      n.score >= 0.68
    )
      continue;
    while (lo < sorted.length && sorted[lo].start < n.start - 0.6) lo++;
    while (hi < sorted.length && sorted[hi].start <= n.start + 0.6) hi++;
    let supported = false,
      lower = false,
      octave = false;
    for (let i = lo; i < hi; i++) {
      const o = sorted[i],
        dt = Math.abs(o.start - n.start),
        interval = pitch - o.pitch.midi;
      if (o === n) continue;
      if (
        dt > 0.055 &&
        Math.abs(interval) <= 2 &&
        o.score >= 0.44 &&
        o.duration >= 0.12
      )
        supported = true;
      if (interval >= 6 && o.score >= n.score + 0.09 && o.duration >= 0.14) {
        lower = true;
        if (
          dt < 0.075 &&
          [12, 19, 24].includes(interval) &&
          o.duration >= n.duration
        )
          octave = true;
      }
    }
    if (supported) continue;
    const spectrum = pitchedTail(n, input);
    if (spectrum?.stable) continue;
    const exposed =
      pitch >= 66 && lower && n.score < 0.46 && n.duration <= 0.29;
    const transient = spectrum?.impulse && n.duration <= 0.24 && n.score < 0.58;
    const partial = octave && n.score < 0.47 && n.duration <= 0.22;
    if (
      transient ||
      partial ||
      (exposed && (spectrum?.weak || n.score < 0.39 || n.duration < 0.16))
    )
      reject.add(n);
  }
  if (!reject.size || reject.size === notes.length) return notes;
  input.onFiltered?.(reject.size);
  return notes.filter((n) => !reject.has(n));
}
