import { cleanLead, pitchedTail, type LeadCleanup } from "./lead-cleanup";
import type { Arrangement, MusicProject, NoteEvent } from "../contracts";
import type { SoloLine, SoloMetrics } from "../contracts/solo";
import { editorTrackProject } from "./tracks";
import { filteredNotes } from "./note-edits";

type Cell = SoloLine["line"][number];
/** Select evidence by musical time, never by file name or song category. */
export function soloEvidence(p: MusicProject, cleanup?: LeadCleanup) {
  const v = p.tracks?.find((t) => t.role === "vocal"),
    b = p.tracks?.find((t) => t.role === "instrumental");
  const raw = filteredNotes(b ? editorTrackProject(p, b.id) : p);
  const guarded = p.sourceKind === "audio" && cleanup?.enabled !== false;
  const backing = guarded
    ? cleanLead(raw, { ...cleanup, onFiltered: undefined })
    : raw;
  const cache = v?.soloLine;
  const f =
    cache && cache.bpm === p.bpm && cache.pickup === (p.score?.pickupBeats ?? 0)
      ? cache
      : undefined;
  const unit = 60 / p.bpm,
    div = f?.div ?? (p.bpm >= 98 ? 2 : 4);
  let offset = f?.offset ?? p.score?.pickupBeats ?? 0;
  const reliability = (step: number) =>
    f?.levels?.[Math.floor((offset + step / div) * unit)] ??
    (f?.levels ? 0 : 1);
  const voice = (f?.line ?? []).filter(
    (n) =>
      n.power > 0.15 &&
      n.midi >= 50 &&
      n.midi <= 73 &&
      reliability(n.step) >= 0.24,
  );
  const first = backing.reduce(
    (s, n) => (n.score >= 0.45 ? Math.min(s, n.start) : s),
    Infinity,
  );
  if (!voice.length && Number.isFinite(first)) offset = (first / unit) % 4;
  const slots = new Map<number, NoteEvent[]>();
  for (const n of backing) {
    if (
      n.pitch.midi < 48 ||
      n.pitch.midi > 85 ||
      n.duration < 0.075 ||
      n.score < 0.34
    )
      continue;
    const k = Math.round((n.start / unit - offset) * div);
    if (k < 0 || (offset + k / div) * unit >= p.duration) continue;
    const bucket = slots.get(k) ?? [];
    bucket.push(n);
    slots.set(k, bucket);
  }
  const line: Cell[] = voice.map((n) => ({ ...n }));
  const detected = new Map<Cell, NoteEvent>();
  let last: Cell | undefined;
  for (const [step, notes] of [...slots].sort((a, b) => a[0] - b[0])) {
    // Leave phrase boundaries clear. Long exposed sections with reliable vocal
    // evidence elsewhere are handled by the cloud fill menu.
    if (
      voice.length &&
      (!f?.levels ||
        (reliability(step) >= 0.24 &&
          voice.some((n) => Math.abs(n.step - step) < 2 * div)) ||
        voice.some(
          (n) => n.step <= step + 0.6 * div && n.end > step - 0.6 * div,
        ))
    )
      continue;
    const rank = (n: NoteEvent) => {
      const pitch = n.pitch.midi;
      const leap =
        last && step - last.step <= 2 * div ? Math.abs(pitch - last.midi) : 0;
      return (
        n.score +
        0.2 * Math.min(0.8, n.duration) +
        0.024 * (Math.min(72, pitch) - 55) -
        0.024 * Math.max(0, leap - 5)
      );
    };
    const note = notes.sort((a, b) => rank(b) - rank(a))[0];
    if (note.pitch.midi < 53 && notes.length === 1 && note.duration < 0.22)
      continue;
    let midi = note.pitch.midi;
    if (midi > 73) midi -= 12;
    if (midi < 50) midi += 12;
    if (last && last.end > step && last.midi > midi + 4 && note.score < 0.75)
      continue;
    if (
      last &&
      last.midi === midi &&
      step - last.step < div &&
      step % div &&
      note.score < 0.68
    ) {
      last.end = Math.max(last.end, step + 1);
      continue;
    }
    if (last && step - last.step < div / 2 && note.score < 0.68) continue;
    last = {
      step,
      midi,
      power: note.score,
      end: step + Math.max(1, Math.round((note.duration / unit) * div)),
      instrumental: true,
    };
    line.push(last);
    detected.set(last, note);
  }
  line.sort((a, b) => a.step - b.step);
  // Check the chosen contour before truncating sustained notes. A single bass
  // note folded up an octave must not interrupt its two low neighbours.
  if (guarded) {
    const skip = new Set<Cell>();
    for (let i = 1; i < line.length - 1; i++) {
      const prev = line[i - 1],
        cell = line[i],
        next = line[i + 1],
        n = detected.get(cell);
      if (
        !n ||
        n.source !== "detected" ||
        n.locked ||
        !prev.instrumental ||
        !next.instrumental
      )
        continue;
      const left = cell.step - prev.step,
        right = next.step - cell.step;
      if (left > div || right > div || Math.abs(prev.midi - next.midi) > 3)
        continue;
      const rise = cell.midi - Math.max(prev.midi, next.midi);
      const bassFold =
        n.pitch.midi < 50 && rise >= 7 && Math.max(prev.midi, next.midi) <= 54;
      const knock =
        rise >= 7 &&
        n.score < 0.5 &&
        n.duration <= 0.19 &&
        cell.end - cell.step <= 1;
      if (bassFold || (knock && !pitchedTail(n, cleanup ?? {})?.stable))
        skip.add(cell);
    }
    for (let i = line.length - 1; i >= 0; i--)
      if (skip.has(line[i])) line.splice(i, 1);
    if (cleanup?.onFiltered) {
      const retained = new Set(backing);
      const eligible = raw.filter(
        (n) =>
          !retained.has(n) &&
          n.pitch.midi <= 85 &&
          n.duration >= 0.075 &&
          n.score >= 0.34,
      );
      cleanup.onFiltered(eligible.length + skip.size);
    }
  }
  for (let i = 1; i < line.length; i++)
    line[i - 1].end = Math.min(line[i - 1].end, line[i].step);
  const notes: NoteEvent[] = line.map((n, i) => ({
    id: "lead-" + i,
    start: (offset + n.step / div) * unit,
    duration: Math.min(
      ((n.end - n.step) * unit) / div,
      p.duration - (offset + n.step / div) * unit,
    ),
    pitch: { midi: n.midi },
    velocity: Math.min(1, n.power),
    role: "melody",
    score: Math.min(1, n.power),
    source: "detected",
  }));
  return {
    line: { offset, div, line },
    notes,
    backing,
    source: { voice: voice.length, instrument: line.length - voice.length },
  };
}

export function measureSolo(
  a: Arrangement,
  f: SoloLine,
  bpm: number,
): SoloMetrics {
  const beat = 60 / bpm;
  const notes = a.notes
    .filter((n) => n.role === "melody")
    .sort((a, b) => a.start - b.start);
  const ref = f.line.map((n) => ({
    ...n,
    start: (f.offset + n.step / f.div) * beat,
  }));
  const used = new Set<number>();
  let repeated = 0,
    jumps = 0,
    breaks = 0,
    unsupported = 0;
  let l = 0;
  for (const [i, n] of notes.entries()) {
    const prev = notes[i - 1],
      window = beat * 0.26;
    while (l < ref.length && ref[l].start < n.start - window) l++;
    let match = -1;
    for (let j = l; j < ref.length && ref[j].start <= n.start + window; j++) {
      if (ref[j].midi === n.pitch.midi && !used.has(j)) {
        match = j;
        break;
      }
    }
    if (match >= 0) used.add(match);
    if (!prev) continue;
    const gap = (n.start - prev.start) / beat;
    if (n.pitch.midi === prev.pitch.midi && gap < 0.99) {
      repeated++;
      if (match < 0) unsupported++;
    }
    if (gap <= 1 && Math.abs(n.pitch.midi - prev.pitch.midi) >= 9) jumps++;
    if (gap <= 1.5 && n.start - prev.start - prev.duration > beat * 0.35)
      breaks++;
  }
  const coverage = (100 * used.size) / Math.max(1, ref.length);
  const loss =
    (100 *
      (unsupported * 1.3 + jumps * 0.75 + breaks * 0.45 + repeated * 0.12)) /
    Math.max(1, notes.length);
  return {
    coverage: +coverage.toFixed(1),
    repeated,
    jumps,
    breaks,
    unsupported,
    score: +Math.max(0, coverage - loss).toFixed(2),
  };
}
export function betterSolo(a: SoloMetrics, b: SoloMetrics) {
  return (
    b.score > a.score + 0.05 &&
    b.coverage >= a.coverage - 1 &&
    b.jumps <= a.jumps + 1 &&
    b.unsupported <= a.unsupported
  );
}
