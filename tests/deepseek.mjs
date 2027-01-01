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
  let selectedId;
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
    const combined = route
      .request()
      .postDataBuffer()
      .includes(Buffer.from('name="paint_provider"\r\n\r\ndeepseek'));
    assert.equal(combined, analyses !== 2);
    return route.fulfill({
      headers: combined ? { "X-Paint-Reservation": "test-plan" } : {},
      json: {
        ...local,
        provider: "deepseek",
        focus: [0.12, 0.18],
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
    assert.ok(
      route
        .request()
        .postDataBuffer()
        .includes(Buffer.from('name="work_id"\r\n\r\n' + selectedId + "\r\n")),
    );
    plans++;
    assert.equal(
      route
        .request()
        .postDataBuffer()
        .includes(Buffer.from('name="reservation"\r\n\r\ntest-plan')),
      plans === 1,
    );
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
    const chosen = page.locator(".reference-list button").nth(1);
    await chosen.click();
    selectedId = (await chosen.locator("img").getAttribute("src")).match(
      /(\d+)\.jpg/,
    )[1];
    const chosenName = await chosen.innerText();
    assert.deepEqual([analyses, plans], [0, 0]);
    await page.setViewportSize({ width: 320, height: 780 });
    assert.ok(
      await page
        .locator(".controls")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    await page.setViewportSize({ width: 390, height: 844 });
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
    await button("恢复智能匹配").waitFor();
    assert.equal(await page.locator(".match strong").innerText(), chosenName);
    assert.ok((await page.locator(".used").innerText()).includes(chosenName));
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
    // Keep the subject label fixed and isolate the new automatic focus.
    const getPoster = async () => {
      await page.locator(".poster-controls .primary:enabled").waitFor();
      return page.locator(".poster-preview img").evaluate(async (img) => {
        await img.decode();
        const c = document.createElement("canvas");
        c.width = 900;
        c.height = 1200;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 600, 900, 600).data.reduce((s, v) => s + v, 0);
      });
    };
    await page.getByLabel("自动题字").selectOption("none");
    const previous = await getPoster();
    await click("DeepSeek 分析原照并重新选诗 · 1 次");
    await page.locator(".wait").waitFor({ state: "hidden" });
    assert.match(
      await page.locator(".focus-control").innerText(),
      /自动.*左上/,
    );
    const updated = await getPoster();
    assert.notEqual(previous, updated);
    await click("调整主体");
    await page.locator(".focus-image").click();
    await click("应用选区");
    await getPoster();
    await click("调整主体");
    await click("恢复自动");
    await click("应用选区");
    assert.equal(await getPoster(), updated);
    await page.getByLabel("自动题字").selectOption("auto");
    await page.locator(".wait").waitFor({ state: "hidden" });
    await page.locator(".verse").getByText("山居秋暝").waitFor();
    assert.deepEqual([analyses, plans], [2, 3]);
    await verifyCloudGallery(browser, base, page);
    // Fail after the joint check but before dispatching the image call.
    await click("日常入画首页");
    await click("艺术转绘");
    await click("示例 · 猫");
    await page.locator(".controls .primary:enabled").waitFor();
    await page.getByLabel("转绘模型").selectOption("deepseek");
    let cancelled = 0;
    await page.route("**/api/cancel-paint", (route) => {
      cancelled++;
      assert.ok(
        route.request().postDataBuffer().includes(Buffer.from("test-plan")),
      );
      return route.fulfill({ status: 204 });
    });
    await page.route("**/api/recommend", (route) =>
      route.fulfill({ status: 503, json: { detail: "匹配测试中断" } }),
    );
    await click("DeepSeek 指导习作");
    await page
      .locator(".error")
      .getByText(/匹配测试中断/)
      .waitFor();
    await page.locator(".wait").waitFor({ state: "hidden" });
    assert.deepEqual([analyses, plans, cancelled], [3, 3, 1]);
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
