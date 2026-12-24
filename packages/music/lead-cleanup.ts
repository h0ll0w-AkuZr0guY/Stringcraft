import type { NoteEvent } from "../contracts";

import type {
  AttackClassifier,
  AttackDecision,
  AttackFeatures,
} from "../contracts/attacks";

export interface LeadReview {
  id: string;
  start: number;
  midi: number;
  reason:
    | Exclude<AttackDecision, "keep">
    | "octave"
    | "spike"
    | "sustain"
    | "protected"
    | "reattack"
    | "shortTone";
  action: "skip" | "retain" | "join";
}
export type LeadCleanup = {
  classify?: AttackClassifier;
  onReview?: (entry: LeadReview) => void;
  protectedIds?: ReadonlySet<string>;
  enabled?: boolean;
  audio?: Pick<AudioBuffer, "sampleRate" | "getChannelData"> & {
    numberOfChannels?: number;
  };
  offset?: number;
  onFiltered?: (count: number) => void;
};

// Compare the energy at the detected fundamental with the whole frame.
// The recurrence only measures one frequency. Audio stays in the host.
export function pitchedTail(
  n: NoteEvent,
  input: LeadCleanup,
): AttackFeatures["acoustic"] {
  const first = channelTail(n, input, 0);
  if ((input.audio?.numberOfChannels ?? 1) < 2) return first;
  const second = channelTail(n, input, 1);
  if (!first || !second) return first ?? second;
  // Protect a tone panned to one side. Require both channels to agree
  // about a fast decay before treating a stereo event as a knock.
  return {
    stable: first.stable || second.stable,
    weak: first.weak && second.weak,
    pitchedHead: first.pitchedHead || second.pitchedHead,
    freshAttack: first.freshAttack || second.freshAttack,
    continuous: !!first.continuous && !!second.continuous,
    impulse: first.impulse && second.impulse,
  };
}
function channelTail(n: NoteEvent, input: LeadCleanup, channel: number) {
  if (!input.audio) return undefined;
  const pcm = input.audio.getChannelData(channel),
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
  const before = onset >= length ? frame(onset - length) : undefined;
  const pitchedHead = head.ratio > 0.1 || mid.ratio > 0.09;
  const freshAttack =
    !!before &&
    head.energy > before.energy * 2.5 &&
    head.tone > before.tone * 2.0 &&
    head.ratio > 0.08;
  const continuous =
    stable &&
    !!before &&
    before.ratio > 0.055 &&
    head.ratio > 0.05 &&
    head.tone <= before.tone * 1.22 &&
    mid.tone <= before.tone * 1.5 &&
    !freshAttack;
  return {
    stable,
    impulse,
    pitchedHead,
    freshAttack,
    continuous,
    weak: mid.ratio < 0.025 && tail.ratio < 0.025,
  };
}

/** Only project probable short non-tonal attacks out of the proposed lead.
 * Never mutate detector output, hand edits, bass or harmony evidence. */
export function cleanLead(notes: NoteEvent[], input: LeadCleanup = {}) {
  if (input.enabled === false || notes.length < 3) return notes;
  const sorted = notes.slice().sort((a, b) => a.start - b.start);
  const reject = new Set<NoteEvent>();
  const rows: LeadReview[] = [];
  let lo = 0,
    hi = 0;
  for (const n of sorted) {
    const pitch = n.pitch.midi;
    if (input.protectedIds?.has(n.id)) {
      rows.push({
        id: n.id,
        start: n.start,
        midi: pitch,
        reason: "protected",
        action: "retain",
      });
      continue;
    }

    if (
      n.source !== "detected" ||
      n.locked ||
      pitch < 53 ||
      n.duration > 0.38 ||
      n.score >= 0.68
    )
      continue;
    while (lo < sorted.length && sorted[lo].start < n.start - 0.6) lo++;
    while (hi < sorted.length && sorted[hi].start <= n.start + 0.6) hi++;
    let incoming = 0,
      outgoing = 0;
    let supported = false,
      lower = false,
      octave = false;
    for (let i = lo; i < hi; i++) {
      const o = sorted[i],
        dt = Math.abs(o.start - n.start),
        interval = pitch - o.pitch.midi;
      if (o === n) continue;
      if (
        dt > 0.035 &&
        dt < 0.32 &&
        Math.abs(interval) >= 1 &&
        Math.abs(interval) <= 2 &&
        o.score >= 0.5
      ) {
        if (
          o.start < n.start &&
          Math.abs(o.start + o.duration - n.start) < 0.07
        )
          incoming |= interval > 0 ? 1 : 2;
        if (
          o.start > n.start &&
          Math.abs(n.start + n.duration - o.start) < 0.07
        )
          outgoing |= interval < 0 ? 1 : 2;
      }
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
    const connectedStep = !!(incoming & outgoing);
    const acoustic = pitchedTail(n, input);
    const cue = {
      midi: pitch,
      score: n.score,
      duration: n.duration,
      supported,
      strongerLow: lower,
      sharedPartial: octave,
      connectedStep,
      acoustic,
    };
    const reason = (input.classify ?? fallback)(cue);
    if (reason === "keep") continue;
    const skip =
      reason === "percussive" || reason === "partial" || reason === "isolated";
    if (skip) reject.add(n);
    rows.push({
      id: n.id,
      start: n.start,
      midi: pitch,
      reason,
      action: skip ? "skip" : "retain",
    });
  }
  if (reject.size === notes.length) return notes;
  for (const row of rows) input.onReview?.(row);
  if (!reject.size) return notes;
  input.onFiltered?.(reject.size);
  return notes.filter((n) => !reject.has(n));
}

// Conservative fallback for earlier plugins or direct library use.
const fallback: AttackClassifier = ({
  midi,
  score,
  duration,
  supported,
  acoustic,
  sharedPartial,
  strongerLow,
}) => {
  if (supported || acoustic?.stable || acoustic?.pitchedHead || midi < 60)
    return "keep";
  if (acoustic?.impulse && duration <= 0.24 && score < 0.58)
    return "percussive";
  if (sharedPartial && score < 0.47 && duration <= 0.22) return "partial";
  if (
    midi >= 66 &&
    strongerLow &&
    score < 0.46 &&
    duration <= 0.29 &&
    (acoustic?.weak || score < 0.39 || duration < 0.16)
  )
    return "isolated";
  return "keep";
};
