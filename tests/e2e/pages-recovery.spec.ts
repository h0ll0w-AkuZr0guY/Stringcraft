import { demoProject } from "../../packages/music/demo";
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("Pages upgrades cached components, recovers a stale tab and exports the actual solo score", async ({
  page,
}) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await page.goto("./");
  const generate = page.getByRole("button", {
    name: "生成吉他编配",
    exact: true,
  });
  await expect(generate).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "专业模式", exact: true }),
  ).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("keyval-store");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("keyval", "readwrite");
          const store = tx.objectStore("keyval");
          for (const id of ["guitar-standard", "harmony-analysis"]) {
            const get = store.get("plugin:" + id);
            get.onsuccess = () => {
              const old = get.result;
              old.manifest.sha256 = "stale";
              old.code = "export default {}";
              store.put(old, "plugin:" + id);
            };
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page
    .getByTestId("whole-audio-input")
    .setInputFiles("tests/fixtures/audio/clean-melody.wav");
  await expect(page.getByRole("status")).toContainText("转录完成");
  await generate.click();
  const feedback = page.getByTestId("generation-result");
  await expect(feedback).toContainText("没有找到可用和弦");
  await feedback.getByRole("button", { name: "生成单线练习谱" }).click();
  await expect(feedback).toHaveAttribute("data-status", "success");
  await expect(page.locator(".tab-note").first()).toBeVisible();
  await feedback.getByRole("button", { name: "播放结果" }).click();
  await expect(
    page.getByRole("button", { name: "暂停播放", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "暂停播放", exact: true }).click();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("vite:preloadError")),
  );
  await page.getByRole("button", { name: "保存并重新加载" }).click();
  await expect(page.locator(".tab-note").first()).toBeVisible();
  await expect(
    page.getByRole("button", { name: /吉他编配 \d+ 个音符/, pressed: true }),
  ).toBeVisible();
  await expect(page.getByText("设置已改变", { exact: false })).toHaveCount(0);
  await page.getByRole("button", { name: "导出", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "导出项目 JSON", exact: true })
    .click();
  const saved = JSON.parse(
    await readFile((await (await pending).path())!, "utf8"),
  );
  expect(saved.name).toBe("clean-melody");
  expect(saved.arrangement.notes.length).toBeGreaterThan(0);
  expect(saved.arrangement.goal).toBe("melody");
  expect(failures).toEqual([]);
});

test("Pages handles invalid audio, retries it and distinguishes silence from music", async ({
  page,
}) => {
  await page.goto("./");
  await expect(
    page.getByRole("button", { name: "上传音频 / MIDI", exact: true }),
  ).toBeEnabled();
  const input = page.getByTestId("whole-audio-input");
  await input.setInputFiles({
    name: "broken.wav",
    mimeType: "audio/wav",
    buffer: Buffer.from("invalid"),
  });
  await expect(page.getByTestId("analysis-failure")).toBeVisible();
  await page.getByRole("button", { name: "重试此录音" }).click();
  await expect(page.getByTestId("analysis-failure")).toBeVisible();
  await input.setInputFiles("tests/fixtures/audio/silence.wav");
  await expect(page.getByRole("status")).toContainText("未识别到可用音符");
  await expect(page.getByTestId("analysis-failure")).toHaveCount(0);
});

test("Pages can polish without credentials, review twice, switch versions and encode MP3", async ({
  page,
}) => {
  let calls = 0;
  await page.route("https://dashscope.aliyuncs.com/**", async (route) => {
    const body = route.request().postDataJSON();
    const input = JSON.parse(body.messages[1].content);
    expect(JSON.stringify(input)).not.toContain("林间来信");
    calls++;
    const answer =
      calls === 1
        ? {
            key: 0,
            ending: 0,
            fills: input.gaps.map((_: unknown, gap: number) => ({
              gap,
              style: "sparse",
            })),
          }
        : { phrasing: "retain" };
    await route.fulfill({
      json: { choices: [{ message: { content: JSON.stringify(answer) } }] },
    });
  });
  await page.goto("./?view=guitar");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page
    .getByLabel("编配目标", { exact: true })
    .first()
    .selectOption("fingerstyle");
  await button("日常").first().click();
  await button("本地润色").click();
  const result = page.getByTestId("generation-result");
  await expect(result).toContainText("本地润色");
  expect(calls).toBe(0);
  await button("AI 润色").click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByLabel(/百炼 Omni/)).not.toBeChecked();
  await dlg.locator("input[type=password]").fill("mock-only");
  await button("完成设置").click();
  await button("AI 润色").click();
  await expect(result).toContainText("2 轮");
  expect(calls).toBe(2);
  await button("简易扫弦").click();
  await expect(button("简易扫弦")).toBeDisabled();
  await expect(page.locator(".tab-stroke-arrow").first()).toBeVisible();
  await button("日常指弹").click();
  await expect(button("日常指弹")).toBeDisabled();
  await button("导出").click();
  const pending = page.waitForEvent("download");
  await button("编配 MP3").click();
  const file = await pending;
  expect(file.suggestedFilename()).toMatch(/\.mp3$/);
  const mp3 = await readFile((await file.path())!);
  expect(mp3.length).toBeGreaterThan(100000);
  expect(mp3[0]).toBe(255);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    "mock-only",
  );
});

test("Pages keeps the score reachable on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  await expect(page.getByText("插件中心", { exact: true })).toHaveCount(0);
  await expect(page.locator(".tab-note").first()).toBeVisible();
  await expect(
    page.locator('[data-track-id="arrangement"] .track-select'),
  ).toHaveAttribute("aria-pressed", "true");
  const toggle = page.locator(".studio-toggle");
  await toggle.click();
  await page
    .getByLabel("编配目标", { exact: true })
    .first()
    .selectOption("fingerstyle");
  await expect(page.getByRole("button", { name: "本地润色" })).toBeVisible();
  await toggle.click();
  await expect(page.getByRole("button", { name: "本地润色" })).toBeHidden();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test("Pages reads a desktop track without asking the desktop to pin or reanalyse stems", async ({
  page,
}) => {
  const api: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/api/v1/")) api.push(req.url());
  });
  const project = demoProject();
  const id = "a".repeat(64);
  const asset = {
    id,
    sha256: id,
    duration: project.duration,
    channels: 1,
    sampleRate: 22050,
    offsetSeconds: 0,
  };
  const imported = {
    ...project,
    id: "offline-stem-test",
    sourceKind: "audio",
    tracks: [
      { id: "vocal", role: "vocal", name: "人声", notes: [], asset },
      {
        id: "backing",
        role: "instrumental",
        name: "伴奏",
        notes: [
          ...project.notes,
          {
            id: "weak-overtone",
            pitch: { midi: 83 },
            start: 0.02,
            duration: 0.11,
            source: "detected",
            score: 0.36,
            velocity: 0.5,
          },
        ],
        asset,
      },
    ],
  };
  await page.goto("./");
  await page.getByTestId("project-import").setInputFiles({
    name: "desktop.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(imported)),
  });
  await expect(page.getByRole("status")).toContainText("已载入工程音符");
  await page
    .getByLabel("编配目标", { exact: true })
    .first()
    .selectOption("fingerstyle");
  const cleanup = page.getByRole("checkbox", { name: "减少打板杂音" });
  await expect(cleanup).toBeChecked();
  await cleanup.uncheck();
  await page.getByRole("button", { name: "本地润色", exact: true }).click();
  await expect(page.getByTestId("generation-result")).toHaveAttribute(
    "data-status",
    "success",
  );
  await expect(page.locator(".workspace-title")).toContainText(
    "已保存在此浏览器",
  );
  await cleanup.check();
  await page.getByRole("button", { name: "本地润色", exact: true }).click();
  await expect(page.getByTestId("generation-result")).toHaveAttribute(
    "data-status",
    "success",
  );
  await page.getByRole("button", { name: "专业模式", exact: true }).click();
  await page.getByRole("button", { name: "关闭设置" }).click();
  await page.locator(".score-analysis > summary").click();
  const panel = page.getByRole("region", { name: "短音复核" });
  await expect(panel).toContainText("仅音符关系");
  await panel.getByRole("button", { name: "定位到 0.02 秒" }).click();
  await panel.getByRole("checkbox", { name: "下次不筛" }).first().check();
  await page.getByRole("button", { name: "本地润色", exact: true }).click();
  await expect(panel).toContainText("已按选择绕过筛选");
  expect(api).toEqual([]);
});
