import { expect, it } from "vitest";
import type { NoteEvent } from "../packages/contracts";
import { demoProject } from "../packages/music/demo";
import { cleanLead } from "../packages/music/lead-cleanup";
import { soloEvidence } from "../packages/music/solo-evidence";

function note(
  start: number,
  midi: number,
  score = 0.75,
  duration = 0.35,
): NoteEvent {
  return {
    id: String(start) + "-" + midi,
    start,
    pitch: { midi },
    score,
    duration,
    velocity: 0.65,
    source: "detected",
  };
}
it("checks the aligned recording and keeps detector data intact", () => {
  const notes = [note(0, 54), note(0.2, 68, 0.55, 0.13), note(0.5, 55)];
  const before = structuredClone(notes);
  const pcm = new Float32Array(16000);
  pcm[9600] = 1;
  const audio = { sampleRate: 8000, getChannelData: () => pcm };
  expect(cleanLead(notes, { audio })).toBe(notes);
  expect(cleanLead(notes, { audio, offset: 1 })).toEqual([notes[0], notes[2]]);
  expect(cleanLead(notes, { audio, offset: 1, enabled: false })).toBe(notes);
  expect(notes).toEqual(before);
});
it("protects edited, locked, sustained, confident and locally supported pitches", () => {
  const hit = note(0.2, 68, 0.38, 0.13);
  const surrounding = [note(0, 54), note(0.5, 55)];
  expect(cleanLead([...surrounding, hit])).toEqual(surrounding);
  for (const override of [
    { source: "manual" as const },
    { locked: true },
    { duration: 0.46 },
    { score: 0.83 },
  ]) {
    const input = [...surrounding, { ...hit, ...override }];
    expect(cleanLead(input)).toBe(input);
  }
  const phrase = [...surrounding, hit, note(0.39, 69)];
  expect(cleanLead(phrase)).toBe(phrase);
});
it("prevents octave-folded bass from cutting a held lead, without changing imported or locked notes", () => {
  const notes = [
    note(0, 53, 0.75, 0.75),
    note(0.5, 49, 0.64, 0.49),
    note(1, 53),
  ];
  const p = {
    ...demoProject(),
    sourceKind: "audio" as const,
    bpm: 120,
    tracks: undefined,
    notes,
    score: undefined,
    melody: [],
  };
  expect(
    soloEvidence(p, { enabled: false }).notes.map((n) => n.pitch.midi),
  ).toEqual([53, 61, 53]);
  const result = soloEvidence(p);
  expect(result.notes.map((n) => n.pitch.midi)).toEqual([53, 53]);
  expect(result.notes[0].duration).toBe(0.75);
  expect(soloEvidence({ ...p, sourceKind: "midi" }).notes).toHaveLength(3);
  notes[1].locked = true;
  expect(soloEvidence(p).notes).toHaveLength(3);
});
