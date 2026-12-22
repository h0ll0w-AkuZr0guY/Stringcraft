import type { NoteEvent } from "../contracts";

// A bass-only input must remain playable. Prefer treble only where the
// instrumental stem actually has a sustained upper line.
export function upperLine(notes: NoteEvent[]) {
  const treble = notes.filter(
    (n) => n.pitch.midi >= 55 || n.locked || n.source === "manual",
  );
  return treble.length >= Math.max(5, notes.length * 0.12) ? treble : notes;
}

export function instrumentalBreaks(
  voice: NoteEvent[],
  backing: NoteEvent[],
  duration: number,
) {
  if (!voice.length) return [];
  const gaps: { start: number; end: number }[] = [];
  let start = 0;
  for (const n of [...voice].sort((a, b) => a.start - b.start)) {
    if (n.start - start >= 2) gaps.push({ start, end: n.start });
    start = Math.max(start, n.start + n.duration);
  }
  if (duration - start >= 2) gaps.push({ start, end: duration });
  return upperLine(backing).filter(
    (n) =>
      n.pitch.midi >= 52 &&
      n.duration >= 0.09 &&
      gaps.some((g) => n.start >= g.start && n.start + n.duration <= g.end),
  );
}
