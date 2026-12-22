import { expect, it, vi } from "vitest";
import { demoProject } from "../packages/music/demo";
import { arrange } from "../plugins/guitar";
import {
  askSolo,
  makeMenu,
  soloControls,
  validateChoice,
} from "../packages/music/solo-advisor";
import type { SoloChoice } from "../packages/contracts/solo";

function fixture() {
  const p = demoProject();
  p.arrangement = arrange(p.melody, {
    difficulty: "normal",
    goal: "fingerstyle",
    pattern: "auto",
    score: p.score,
    bpm: p.bpm,
    capo: 0,
    transpose: 0,
  });
  const menu = makeMenu(p, {
    offset: 0,
    div: 2,
    line: [{ step: 30, end: 32, midi: 62, power: 0.8 }],
  });
  const choice: SoloChoice = {
    key: 0,
    ending: 0,
    fills: menu.gaps.map((_, gap) => ({ gap, style: "flow" })),
  };
  return { p, menu, choice };
}
it("only sends derived evidence to compatible endpoints, without provider extensions", async () => {
  const { p, menu, choice } = fixture();
  expect(menu.gaps.length).toBe(2);
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({
      choices: [{ message: { content: JSON.stringify(choice) } }],
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  try {
    const settings = {
      key: "private-test-token",
      endpoint: "https://provider.invalid/v1/",
      model: "model",
    };
    await expect(askSolo(settings, menu)).resolves.toEqual(choice);
    const [url, request] = fetcher.mock.calls[0];
    expect(url).toEqual("https://provider.invalid/v1/chat/completions");
    const body = String(request.body);
    for (const secret of [
      settings.key,
      p.name,
      p.notes[0].id,
      "sourceIds",
      "enable_thinking",
      "asset",
    ])
      expect(body).not.toContain(secret);
    expect(JSON.parse(JSON.parse(body).messages[1].content)).toEqual(menu);
    expect(request.redirect).toBe("error");
    await expect(
      askSolo({ ...settings, endpoint: "http://unsafe.invalid" }, menu),
    ).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("rejects invented keys, duplicated or omitted breaks and unsolicited notation", () => {
  const { menu, choice } = fixture();
  for (const bad of [
    { ...choice, key: 99 },
    { ...choice, fills: [] },
    { ...choice, fills: [choice.fills[0], choice.fills[0]] },
    { ...choice, notes: [] },
    { ...choice, ending: -1 },
  ])
    expect(() => validateChoice(menu, bad)).toThrow();
});
it("protects repeated pitches in a slow passage and respects explicit rests", () => {
  const { p, menu, choice } = fixture();
  menu.bpm = 80;
  menu.gaps[0].repeatedPitch = 62;
  choice.fills[1].style = "rest";
  const controls = soloControls(p, menu, choice);
  expect(controls.fills).toHaveLength(1);
  expect(controls.styles).toEqual([{ mode: "sparse", repeat: 62 }]);
});
