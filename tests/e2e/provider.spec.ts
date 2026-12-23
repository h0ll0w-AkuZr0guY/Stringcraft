import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
// Explicit opt-in only. Never record credentials in screenshots, video or traces.
test.use({ trace: "off", screenshot: "off", video: "off" });
test("opt-in actual Pages BYOK call uses the official provider and validated candidates", async ({
  page,
}) => {
  test.skip(
    !process.env.STRINGCRAFT_PROVIDER_KEY_FILE,
    "No provider credential supplied",
  );
  const text = await readFile(
    process.env.STRINGCRAFT_PROVIDER_KEY_FILE!,
    "utf8",
  );
  const key = text.match(/sk-[A-Za-z0-9_.-]{20,}/)?.[0];
  if (!key)
    throw new Error("Credential format not recognized; file was not logged");
  await page.goto("./?view=guitar");
  await expect(
    page.getByRole("button", { name: "生成吉他编配", exact: true }),
  ).toBeEnabled();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const endpoint = "https://dashscope.aliyuncs.com/compatible-mode/v1";
  const origin = new URL(page.url());
  if (!["127.0.0.1", "localhost"].includes(origin.hostname))
    throw Error("Run credential tests on a local preview");
  await page
    .getByLabel("编配目标", { exact: true })
    .first()
    .selectOption("fingerstyle");
  await button("日常").first().click();
  await button("AI 润色").click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByLabel("API 地址")).toHaveValue(endpoint);
  if (process.env.STRINGCRAFT_TEST_OMNI === "1")
    await dlg.getByLabel(/百炼 Omni/).check();
  let calls = 0;
  page.on("response", (r) => {
    if (r.url() === endpoint + "/chat/completions" && r.status() === 200)
      calls++;
  });
  await dlg
    .locator("input[type=password]")
    .fill(key)
    .catch(() => {
      throw Error("Credential field unavailable");
    });
  await button("完成设置").click();
  await button("AI 润色").click();
  await expect(page.getByTestId("generation-result")).toContainText("2 轮", {
    timeout: 105000,
  });
  expect(calls).toBe(2);
  await button("导出").click();
  const d = page.waitForEvent("download");
  await button("导出项目 JSON").click();
  const exported = await readFile((await (await d).path())!, "utf8");
  expect(exported.includes(key)).toBe(false);
  expect(JSON.parse(exported).arrangement.soloReport.audio).toBe(
    process.env.STRINGCRAFT_TEST_OMNI === "1",
  );
});
