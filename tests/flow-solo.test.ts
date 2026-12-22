import { test, expect } from "vitest";
import { flowSolo, phraseRepeats } from "../plugins/guitar/flow-solo";
import { openVoicings } from "../plugins/guitar/voicings";
import { sampleBalance } from "../packages/music/audio";

const cells = [55, 57, 59, 62, 64, 62, 60, 59].map((midi, i) => ({
  step: i * 2,
  end: i * 2 + 1,
  midi,
  power: 0.8,
}));
test("bass and brush cannot preempt the solo or move it by an octave", () => {
  const data = { offset: 0, div: 4, line: cells };
  const bare = flowSolo(data, [], 0, 80, 5);
  const withBass = flowSolo(
    data,
    [
      {
        shape: openVoicings.find((g) => g.id === "G")!,
        beat: 0,
        endBeat: 4,
        transition: 0,
        name: "G",
        chordId: "test",
      },
    ],
    0,
    80,
    5,
  );
  expect(withBass.actions.filter((n) => n.role === "melody")).toEqual(
    bare.actions,
  );
  expect(withBass.actions.some((n) => n.role === "bass")).toBe(true);
  expect(bare.actions.every((n) => n.durationBeats >= 0.5)).toBe(true);
  expect(withBass.issues).toHaveLength(0);
});
test("repeated recitative leaves room for accompaniment without masking a peak", () => {
  const line = Array.from({ length: 15 }, (_, i) => ({
    step: i * 2,
    end: i * 2 + 2,
    midi: i === 7 ? 69 : 60,
    power: 0.8,
  }));
  const out = phraseRepeats(line, 4);
  expect(out.length).toBeLessThan(line.length);
  expect(out.filter((n) => n.midi === 69)).toEqual([line[7]]);
  expect(line[0].end).toEqual(2);
  expect(phraseRepeats(cells, 4)).toEqual(cells);
});
test("layer compensation preserves silence and limits boosts", () => {
  const fake = (level: number) =>
    ({
      sampleRate: 100,
      getChannelData: () => new Float32Array(100).fill(level),
    }) as unknown as AudioBuffer;
  expect(sampleBalance(fake(0))).toBe(1);
  expect(sampleBalance(fake(0.005))).toBeLessThanOrEqual(3.2);
  expect(sampleBalance(fake(0.02))).toBeGreaterThan(sampleBalance(fake(0.1)));
});
