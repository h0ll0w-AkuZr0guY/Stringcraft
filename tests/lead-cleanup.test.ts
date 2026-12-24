import { readFileSync } from "node:fs";
import { classifyAttack } from "../plugins/guitar/attack-analysis";
import { flowSolo } from "../plugins/guitar/flow-solo";
import type { LeadReview } from "../packages/music/lead-cleanup";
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

it("separates an unpitched hit from a pitched muted attack and a sliding connection", () => {
  const cue = {
    midi: 68,
    score: 0.42,
    duration: 0.13,
    strongerLow: true,
    sharedPartial: false,
    supported: false,
    connectedStep: false,
  };
  const acoustic = {
    stable: false,
    weak: true,
    pitchedHead: false,
    impulse: true,
    freshAttack: false,
  };
  expect(classifyAttack({ ...cue, acoustic })).toBe("percussive");
  expect(
    classifyAttack({ ...cue, acoustic: { ...acoustic, pitchedHead: true } }),
  ).toBe("damped");
  expect(
    classifyAttack({ ...cue, acoustic: { ...acoustic, stable: true } }),
  ).toBe("resonant");
  expect(classifyAttack({ ...cue, acoustic, connectedStep: true })).toBe(
    "transition",
  );
  expect(classifyAttack({ ...cue, sharedPartial: true })).toBe("partial");
  expect(classifyAttack({ ...cue, supported: true })).toBe("keep");
});
it("does not extend a damped attack up to the next note", () => {
  const plan = flowSolo(
    {
      offset: 0,
      div: 2,
      line: [
        {
          step: 0,
          end: 1,
          midi: 64,
          power: 0.55,
          instrumental: true,
          dampedSeconds: 0.12,
        },
        { step: 2, end: 4, midi: 65, power: 0.8, instrumental: true },
      ],
    },
    [],
    0,
    120,
    3,
  );
  expect(plan.actions[0].durationBeats).toBeCloseTo(0.24);
  expect(plan.issues).toEqual([]);
});
it("reports the original bass time and honors a scoped exception when building the next take", () => {
  const notes = [note(0, 53), note(0.5, 49, 0.64, 0.49), note(1, 53)];
  const p = {
    ...demoProject(),
    sourceKind: "audio" as const,
    bpm: 120,
    tracks: undefined,
    notes,
    score: undefined,
    melody: [],
  };
  const rows: LeadReview[] = [];
  const result = soloEvidence(p, {
    classify: classifyAttack,
    onReview: (r) => rows.push(r),
  });
  expect(rows).toMatchObject([
    { id: notes[1].id, start: 0.5, midi: 49, reason: "octave", action: "skip" },
  ]);
  expect(result.line.excludedIds).toEqual([notes[1].id]);
  const protectedTake = soloEvidence(p, {
    classify: classifyAttack,
    protectedIds: new Set([rows[0].id]),
  });
  expect(protectedTake.line.excludedIds).toBeUndefined();
  expect(protectedTake.notes).toHaveLength(3);
});
it("detects a knock when the left channel is silent and never passes samples to the classifier", () => {
  const pcm = new Float32Array(8000);
  pcm[1600] = 1;
  const audio = {
    numberOfChannels: 2,
    sampleRate: 8000,
    getChannelData: (channel: number) =>
      channel ? pcm : new Float32Array(8000),
  };
  const rows: LeadReview[] = [];
  const notes = [note(0, 54), note(0.2, 68, 0.55, 0.13), note(0.5, 55)];
  const take = cleanLead(notes, {
    audio,
    classify: (cue) => {
      expect(cue).not.toHaveProperty("audio");
      return classifyAttack(cue);
    },
    onReview: (r) => rows.push(r),
  });
  expect(take).toHaveLength(2);
  expect(rows[0].reason).toBe("percussive");
});

function fixture(id: "sustain" | "repeated") {
  const wav = readFileSync("tests/fixtures/audio/" + id + ".wav");
  const sampleRate = wav.readUInt32LE(24),
    offset = wav.indexOf("data") + 8;
  const pcm = Float32Array.from(
    new Int16Array(
      wav.buffer,
      wav.byteOffset + offset,
      (wav.length - offset) / 2,
    ),
    (v) => v / 32768,
  );
  return { sampleRate, getChannelData: () => pcm };
}
it("extends a split sustain without stealing the following pitch and preserves distinct reattacks", () => {
  const p = {
    ...demoProject(),
    sourceKind: "audio" as const,
    bpm: 120,
    tracks: undefined,
    score: undefined,
    melody: [],
  };
  const notes = [
    note(0.25, 64, 0.83, 0.31),
    note(0.5, 64, 0.41, 0.62),
    note(1, 60, 0.57, 0.44),
  ];
  const rows: LeadReview[] = [];
  const held = soloEvidence(
    { ...p, notes },
    {
      audio: fixture("sustain"),
      classify: classifyAttack,
      onReview: (r) => rows.push(r),
    },
  );
  expect(rows).toContainEqual(expect.objectContaining({ reason: "sustain" }));
  expect(held.notes[0].duration).toBeCloseTo(0.75);
  expect(held.notes[1].pitch.midi).toBe(60);
  const picked = [
    note(0.25, 64, 0.83, 0.48),
    note(0.9, 64, 0.57, 0.48),
    note(1.55, 64, 0.6, 0.48),
  ];
  const repeats = soloEvidence(
    { ...p, bpm: 60 / 1.3, notes: picked },
    { audio: fixture("repeated"), classify: classifyAttack },
  );
  expect(repeats.notes).toHaveLength(3);
  expect(repeats.line.line[1].reattack).toBe(true);
  const tight = soloEvidence(
    { ...p, bpm: 60 / 1.3, notes: [...picked, note(1.22, 67, 0.86, 0.2)] },
    { audio: fixture("repeated"), classify: classifyAttack },
  );
  expect(tight.notes.some((n) => n.pitch.midi === 67)).toBe(true);
});
