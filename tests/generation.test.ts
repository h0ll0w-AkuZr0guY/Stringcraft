import { arrangementRevision } from "../packages/music/arrangement-revision";
import { extractMelody } from "../plugins/melody";
import { beforeEach, expect, it, vi } from "vitest";
import { demoProject } from "../packages/music/demo";
import { finishSolo } from "../plugins/guitar/finish";
import { arrange } from "../plugins/guitar";
import { planArrangement } from "../plugins/arrangement-planner";
const state = vi.hoisted(() => ({
  disabled: "",
  outdated: "",
  empty: false,
  invalid: false,
  ai: false,
  failReview: false,
  cancel: null as AbortController | null,
}));
vi.mock("../packages/plugin-host", () => ({
  catalog: async () =>
    [
      "melody-tracker",
      "harmony-analysis",
      "guitar-standard",
      "guitar-samples",
      "standard-exporters",
      "arrangement-planner",
      "bailian-advisor",
    ].map((id) => ({ id, name: id, sha256: "current" })),
  installed: async (id: string) => ({
    code: "code",
    enabled: state.disabled !== id,
    manifest: {
      version: "local",
      sha256: state.outdated === id ? "old" : "current",
    },
  }),
  install: vi.fn(),
  ensureBundledPlugin: vi.fn(),
  load: async () => ({
    reviewSolo: async () => {
      if (state.failReview) throw Error("review failed");
      return { phrasing: "retain" };
    },
    adviseSolo: async (
      _: unknown,
      m: import("../packages/contracts/solo").SoloMenu,
    ) => {
      state.cancel?.abort();
      if (!state.ai) throw Error("unreachable");
      return {
        key: 0,
        ending: 0,
        fills: m.gaps.map((_, gap) => ({ gap, style: "sparse" })),
      };
    },
    advise: async () => {
      state.cancel?.abort();
      throw new Error("provider failure");
    },
  }),
  invoke: vi.fn(async (id: string, method: string, args: any[]) => {
    if (method === "finishSolo") return finishSolo(args[0], args[1], args[2]);
    if (method === "extractMelody") return extractMelody(args[0]);
    if (method === "planArrangement") return planArrangement(args[0], args[1]);
    if (method === "analyzeHarmony") return args[1];
    if (method === "recommendCapos") return [{ capo: 0, score: 100 }];
    if (method === "arrange") {
      const result = arrange(args[0], args[1]);
      if (state.empty) result.notes = [];
      if (state.invalid) result.notes[0].duration = -1;
      return result;
    }
    throw new Error("Unexpected worker method");
  }),
}));
import { generationPlugins, runGeneration } from "../packages/music/generate";
import { invoke } from "../packages/plugin-host";
const options = {
  difficulty: "normal" as const,
  capo: 0,
  transpose: 0,
  bpm: 120,
  goal: "accompaniment" as const,
  pattern: "strum" as const,
  autoCapo: true,
  useAI: false,
};
const ai = { key: "test", endpoint: "https://example.invalid", model: "mock" };
beforeEach(() => {
  state.disabled = "";
  state.outdated = "";
  state.empty = false;
  state.invalid = false;
  state.cancel = null;
  state.ai = false;
  state.failReview = false;
  vi.clearAllMocks();
});
it("returns a validated new project, preserving the original, and exposes worker phases", async () => {
  const p = demoProject(),
    before = structuredClone(p),
    phases: string[] = [];
  const result = await runGeneration(
    p,
    options,
    ai,
    new AbortController().signal,
    (v) => phases.push(v),
  );
  expect(result.project.arrangement!.notes.length).toBeGreaterThan(0);
  expect(p).toEqual(before);
  expect(phases).toContain("寻找可用指型");
  expect(vi.mocked(invoke).mock.calls.map((c) => c[1])).toEqual([
    "planArrangement",
    "recommendCapos",
    "arrange",
  ]);
});
it("detects incompatible cached or disabled plugins before invoking any computation", async () => {
  state.outdated = "guitar-standard";
  state.disabled = "harmony-analysis";
  expect(await generationPlugins()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ reason: "update" }),
      expect.objectContaining({ reason: "disabled" }),
    ]),
  );
  await expect(
    runGeneration(
      demoProject(),
      options,
      ai,
      new AbortController().signal,
      () => {},
    ),
  ).rejects.toMatchObject({ recovery: "plugins" });
  expect(invoke).not.toHaveBeenCalled();
});
it("empty or invalid results cannot become successful projects", async () => {
  const p = demoProject(),
    before = structuredClone(p);
  state.empty = true;
  await expect(
    runGeneration(p, options, ai, new AbortController().signal, () => {}),
  ).rejects.toThrow("没有生成");
  state.empty = false;
  state.invalid = true;
  await expect(
    runGeneration(p, options, ai, new AbortController().signal, () => {}),
  ).rejects.toThrow();
  expect(p).toEqual(before);
});
it("unknown harmony offers a concrete correction path without inventing chords", async () => {
  const p = demoProject();
  p.score!.chords = [];
  await expect(
    runGeneration(p, options, ai, new AbortController().signal, () => {}),
  ).rejects.toMatchObject({ recovery: "melody" });
});
it("cancelling optional advice cannot fall back into generation", async () => {
  const control = new AbortController();
  state.cancel = control;
  await expect(
    runGeneration(
      demoProject(),
      { ...options, useAI: true },
      ai,
      control.signal,
      () => {},
    ),
  ).rejects.toThrow();
  expect(vi.mocked(invoke).mock.calls.some((c) => c[1] === "arrange")).toBe(
    false,
  );
});
it("a conflicting locked fingering rejects the new arrangement and preserves the old one", async () => {
  const p = demoProject();
  p.arrangement = arrange(p.notes, {
    ...options,
    goal: "melody",
    score: p.score,
  });
  p.arrangement.notes[0].locked = true;
  const before = structuredClone(p);
  await expect(
    runGeneration(
      p,
      { ...options, capo: 12, autoCapo: false },
      ai,
      new AbortController().signal,
      () => {},
    ),
  ).rejects.toThrow();
  expect(p).toEqual(before);
});

it("direct whole-file melody generation does not treat the initial empty score as a selected voice", async () => {
  const p = demoProject();
  p.sourceKind = "audio";
  p.score!.events = [];
  p.melody = [];
  p.harmonyAnalysis = {
    version: 1,
    method: "fixture",
    duration: p.duration,
    frameHop: 0.5,
    segments: [],
    executions: [],
    warnings: [],
  };
  const before = structuredClone(p);
  const result = await runGeneration(
    p,
    { ...options, goal: "melody" },
    ai,
    new AbortController().signal,
    () => {},
  );
  expect(result.project.arrangement!.notes.length).toBeGreaterThan(0);
  expect(result.project.melody.length).toBeGreaterThan(0);
  expect(p).toEqual(before);
});
const soloOptions = { ...options, goal: "fingerstyle" as const, polish: true };
function soloProject() {
  const p = demoProject();
  p.tracks = [
    { id: "back", role: "instrumental", name: "back", notes: p.notes },
    {
      id: "voice",
      role: "vocal",
      name: "v",
      notes: p.melody,
      soloLine: {
        bpm: p.bpm,
        pickup: 0,
        offset: 0,
        div: 2,
        line: p.melody.map((n, i) => ({
          step: 2 * i,
          end: 2 * i + 1,
          midi: n.pitch.midi,
          power: 0.8,
        })),
      },
    },
  ];
  return p;
}
it("network failure retains the validated local solo", async () => {
  const p = soloProject();
  const result = await runGeneration(
    p,
    soloOptions,
    ai,
    new AbortController().signal,
    () => {},
  );
  expect(result.advice).toContain("本地底稿");
  expect(result.project.arrangement?.notes.length).toBeGreaterThan(0);
});
it("validated solo goes through the guitar worker without editing source tracks", async () => {
  const p = soloProject(),
    original = structuredClone(p);
  state.ai = true;
  const result = await runGeneration(
    p,
    soloOptions,
    ai,
    new AbortController().signal,
    () => {},
  );
  expect(result.advice).toContain("润色完成");
  expect(result.project.arrangement?.soloReport?.rounds).toBe(2);
  const snapshot = JSON.parse(JSON.stringify(result.project));
  expect(snapshot.arrangement.soloRevision).toBe(arrangementRevision(snapshot));
  snapshot.tracks[1].soloLine.line[0].midi++;
  expect(snapshot.arrangement.soloRevision).not.toBe(
    arrangementRevision(snapshot),
  );
  expect(result.project.arrangement?.performance?.issues).toEqual([]);
  expect(p).toEqual(original);
});
it("cancel during polish never commits the fallback", async () => {
  const control = new AbortController();
  state.cancel = control;
  await expect(
    runGeneration(soloProject(), soloOptions, ai, control.signal, () => {}),
  ).rejects.toThrow();
  expect(control.signal.aborted).toBe(true);
});

import { soloEvidence, betterSolo } from "../packages/music/solo-evidence";
import { deriveSolo } from "../plugins/guitar/variants";
it("uses instrumental evidence for a weak residual stem and requires no key", async () => {
  const p = soloProject();
  p.tracks![1].soloLine!.levels = Array(Math.ceil(p.duration)).fill(0.01);
  const data = soloEvidence(p);
  expect(data.source.voice).toBe(0);
  expect(data.source.instrument).toBeGreaterThan(0);
  const phases: string[] = [];
  const result = await runGeneration(
    p,
    soloOptions,
    { ...ai, key: "" },
    new AbortController().signal,
    (x) => phases.push(x),
  );
  const base = result.project.arrangement!;
  expect(base.soloReport?.rounds).toBe(0);
  expect(phases.join("")).not.toContain("首轮");
  const previous = structuredClone(base);
  const strum = deriveSolo(base, "strum");
  expect(strum.notes.length).toBeGreaterThan(0);
  expect(strum.notes.every((n) => n.attack === "strum" && n.fret <= 5)).toBe(
    true,
  );
  expect(base).toEqual(previous);
});
it("keeps the first accepted solo if review fails", async () => {
  state.ai = true;
  state.failReview = true;
  const result = await runGeneration(
    soloProject(),
    soloOptions,
    ai,
    new AbortController().signal,
    () => {},
  );
  expect(result.project.arrangement?.soloReport).toMatchObject({
    rounds: 1,
    selected: 1,
  });
  expect(result.advice).toContain("复核未通过");
});
it("supports a single paid round", async () => {
  state.ai = true;
  const result = await runGeneration(
    soloProject(),
    soloOptions,
    { ...ai, rounds: 1 },
    new AbortController().signal,
    () => {},
  );
  expect(result.project.arrangement?.soloReport?.rounds).toBe(1);
});
it("does not trade away melody evidence for a better scalar score", () => {
  const m = {
    score: 90,
    coverage: 98,
    jumps: 1,
    unsupported: 0,
    breaks: 2,
    repeated: 1,
  };
  expect(betterSolo(m, { ...m, score: 91, coverage: 94 })).toBe(false);
  expect(betterSolo(m, { ...m, score: 91, breaks: 0 })).toBe(true);
});
