import assert from "node:assert/strict";
import { verifyCloudGallery } from "./gallery.mjs";

// Exercise the real renderer, storage and selection controls. Intercept both
// cloud routes before navigation so this also works on a configured instance.
export async function verifyDeepSeek(browser, base, dir) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const field = (req, name) =>
    req
      .postDataBuffer()
      .includes(Buffer.from('name="provider"\r\n\r\n' + name + "\r\n"));
  let local,
    analyses = 0,
    plans = 0;
  await page.route("**/api/settings", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    assert.deepEqual(Object.keys(json).sort(), ["deepseek", "openai"]);
    json.deepseek.ready = true;
    json.openai.ready = false;
    await route.fulfill({ json });
  });
  await page.route("**/api/analyze", async (route) => {
    if (field(route.request(), "local")) {
      const response = await route.fetch();
      local = await response.json();
      return route.fulfill({ response });
    }
    if (!field(route.request(), "deepseek") || !local) return route.abort();
    analyses++;
    return route.fulfill({
      json: {
        ...local,
        provider: "deepseek",
        model: "deepseek-flash",
        tags: ["湖水", "远山", "山峰", "自然", "宁静"],
      },
    });
  });
  await page.route("**/api/paint", async (route) => {
    if (!field(route.request(), "deepseek")) return route.abort();
    assert.ok(
      route
        .request()
        .postDataBuffer()
        .includes(Buffer.from('name="fidelity"\r\n\r\n80\r\n')),
    );
    plans++;
    if (plans === 3)
      return route.fulfill({
        status: 502,
        json: { detail: "画法数据不可用，已保留上一版。" },
      });
    const palette =
      plans === 1
        ? [
            [20, 35, 105],
            [96, 120, 222],
            [192, 212, 250],
          ]
        : [
            [112, 48, 16],
            [195, 111, 46],
            [255, 227, 181],
          ];
    return route.fulfill({
      json: {
        model: "deepseek-flash",
        guide: { palette, strength: 0.48, stroke: 1.1, direction: "contour" },
      },
    });
  });
  const viewer = page.locator(".viewer>img").first();
  const pixel = () =>
    viewer.evaluate(async (img) => {
      await img.decode();
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(img, 0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    });
  try {
    await page.goto(base, { waitUntil: "networkidle" });
    await click("模型设置");
    for (const role of ["分析模型", "转绘模型"])
      assert.equal(await page.getByLabel(role).inputValue(), "deepseek");
    await page.screenshot({ path: dir + "/deepseek-settings.png" });
    await click("完成");
    await click("示例 · 湖光山色");
    await page.getByRole("slider", { name: "主体保真度" }).fill("80");
    await click("DeepSeek 指导习作");
    await page
      .locator(".used")
      .getByText(/deepseek-flash.*本地绘制/)
      .waitFor();
    await page.locator(".wait").waitFor({ state: "hidden" });
    const first = await pixel();
    await click("重新获取画法并绘制");
    await page.locator(".wait").waitFor({ state: "hidden" });
    const second = await pixel();
    assert.ok(
      second[0] > first[0] + 20 && second[2] < first[2] - 20,
      "guide must affect output",
    );
    await click("重新获取画法并绘制");
    await page
      .locator(".error")
      .getByText(/已保留上一版/)
      .waitFor();
    assert.deepEqual(await pixel(), second);
    await page.reload({ waitUntil: "networkidle" });
    await click("我的画廊");
    await page.locator(".thumb").first().click();
    await page
      .locator(".used")
      .getByText(/deepseek-flash.*本地绘制/)
      .waitFor();
    assert.deepEqual(await pixel(), second);
    await click("生活海报");
    await page.locator(".poster-preview img").waitFor();
    assert.deepEqual([analyses, plans], [1, 3]);
    await page.evaluate(() => {
      localStorage.setItem("studio-image", "retired-provider");
      localStorage.setItem("studio-vision", "local");
    });
    await page.reload({ waitUntil: "networkidle" });
    await click("模型设置");
    assert.equal(await page.getByLabel("转绘模型").inputValue(), "local");
    await page.getByLabel("分析模型").selectOption("deepseek");
    await click("完成");
    await click("生活海报");
    await click("示例 · 湖光山色");
    await click("DeepSeek 分析原照并重新选诗 · 1 次");
    await page.locator(".wait").waitFor({ state: "hidden" });
    await page.locator(".verse").getByText("山居秋暝").waitFor();
    assert.deepEqual([analyses, plans], [2, 3]);
    await verifyCloudGallery(browser, base, page);
    assert.deepEqual(errors, []);
    console.log(
      "DeepSeek: selection, two palettes, failure, history and poster verified with simulated cloud responses.",
    );
  } catch (e) {
    await page.screenshot({
      path: dir + "/deepseek-failed.png",
      fullPage: true,
    });
    throw e;
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
  }
}
