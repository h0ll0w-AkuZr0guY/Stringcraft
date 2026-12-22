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
  ).toHaveCount(0);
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
