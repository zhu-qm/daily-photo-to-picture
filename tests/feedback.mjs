import assert from "node:assert/strict";
import { verifyCloudGallery } from "./gallery.mjs";

export async function verifyFeedback(browser, base, dir) {
  const page = await browser.newPage({
    viewport: { width: 1320, height: 940 },
  });
  page.setDefaultTimeout(16000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const reviews = [];
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const ready = () => page.locator(".wait").waitFor({ state: "hidden" });
  const art = page.getByAltText("转绘结果");
  const hash = (img) =>
    img.evaluate(async (img) => {
      await img.decode();
      return Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            await (await fetch(img.src)).arrayBuffer(),
          ),
        ),
      );
    });
  await page.addInitScript(() => {
    for (const k of ["vision", "image"])
      localStorage.setItem("studio-" + k, "local");
  });
  await page.route("**/api/**", async (route) => {
    const r = route.request(),
      path = new URL(r.url()).pathname;
    if (path === "/api/settings") {
      const settings = await (await route.fetch()).json();
      settings.deepseek.ready = true;
      settings.deepseek.cost.vision = 0.03;
      return route.fulfill({ json: settings });
    }
    if (path === "/api/critique") {
      reviews.push(r.postDataBuffer().toString("latin1"));
      return reviews.length === 1
        ? route.fulfill({
            json: {
              summary: "湖面和远山笔法过于相似。",
              issues: ["marks", "subject"],
            },
          })
        : route.fulfill({ status: 429, json: { detail: "评画额度不足。" } });
    }
    if (
      r.method() === "GET" ||
      path === "/api/recommend" ||
      path === "/api/paint-kit" ||
      (path === "/api/analyze" &&
        r
          .postDataBuffer()
          .includes(Buffer.from('name="provider"\r\n\r\nlocal')))
    )
      return route.continue();
    errors.push(path);
    return route.abort();
  });
  try {
    await page.goto(base, { waitUntil: "networkidle" });
    await page
      .locator(".style-list button")
      .filter({ hasText: "厚涂油画" })
      .click();
    await click("示例 · 湖光山色");
    await click("绘制本地习作");
    await art.waitFor();
    await ready();
    const first = await hash(art);
    await click("对比版本");
    await page.getByText(/还没有其他版本/).waitFor();
    await click("关闭");
    await click("太像照片");
    await click("笔触不明显");
    await page.getByRole("slider", { name: "转绘强度" }).fill("80");
    await click("恢复默认");
    await click("前往绘制设置");
    assert.deepEqual(await hash(art), first);
    assert.equal(reviews.length, 0);
    const kit = page.waitForRequest("**/api/paint-kit");
    const file = page.waitForEvent("download");
    await click("下载重绘素材");
    const payload = (await kit).postDataBuffer().toString("latin1");
    assert.match(payload, /name="feedback"\r\n\r\nphoto/);
    assert.match(payload, /name="feedback"\r\n\r\nmarks/);
    await file;
    await click("从原照重画习作");
    await page.getByText(/本版已应用/).waitFor();
    await ready();
    const second = await hash(art);
    assert.notDeepEqual(second, first);
    await page.locator(".toast").waitFor({ state: "hidden" });
    await page.screenshot({ path: dir + "/feedback.png", fullPage: true });
    await click("对比版本");
    const older = page.getByAltText("对比版本");
    assert.deepEqual(await hash(older), first);
    assert.deepEqual(await hash(page.getByAltText("当前作品")), second);
    await page.screenshot({ path: dir + "/versions.png" });
    await page.setViewportSize({ width: 360, height: 760 });
    assert.ok(
      await page
        .locator("dialog")
        .evaluate((d) => d.scrollWidth <= d.clientWidth),
    );
    await click("关闭");
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    );
    await click("用这幅画做海报");
    await click("保存到画廊");
    await button("已保存").waitFor();
    await click("返回转绘选画风");
    await click("清空");
    await click("从原照重画习作");
    await ready();
    await click("对比版本");
    await page.getByLabel("选择对比版本").waitFor();
    assert.equal(
      await page.locator("dialog option").count(),
      2,
      "poster must not duplicate the painting",
    );
    assert.deepEqual(await hash(older), second);
    await page.getByLabel("选择对比版本").selectOption("1");
    assert.deepEqual(await hash(older), first);
    await click("关闭");
    await verifyCloudGallery(browser, base, page);
    await page.reload({ waitUntil: "networkidle" });
    await click("我的画廊");
    await page.locator(".thumb").nth(2).click();
    await ready();
    assert.deepEqual(await hash(art), second);
    assert.equal(await button("太像照片").getAttribute("aria-pressed"), "true");
    await page
      .locator(".style-list button")
      .filter({ hasText: "水彩" })
      .click();
    assert.equal(
      await button("太像照片").getAttribute("aria-pressed"),
      "false",
    );
    await click("设置 AI 评画");
    await page.getByLabel("分析模型").selectOption("deepseek");
    await click("完成");
    await page
      .locator(".review-action")
      .getByText(/0.03 CNY/)
      .waitFor();
    await click("色彩不协调");
    assert.equal(reviews.length, 0);
    await click("AI 评画");
    await button("采纳建议").waitFor();
    assert.equal(reviews.length, 1);
    for (const part of [
      'name="file"; filename="file.jpg"',
      'name="painting"; filename="painting.jpg"',
      'name="style"\r\n\r\nimpasto',
      'name="provider"\r\n\r\ndeepseek',
    ])
      assert.ok(reviews[0].includes(part), part);
    assert.equal(
      await button("主体失真").getAttribute("aria-pressed"),
      "false",
    );
    await click("采纳建议");
    for (const key of ["笔触不明显", "主体失真", "色彩不协调"])
      assert.equal(await button(key).getAttribute("aria-pressed"), "true");
    assert.equal(reviews.length, 1);
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    );
    await page.waitForTimeout(250);
    await page
      .locator(".repaint")
      .screenshot({ path: dir + "/feedback-mobile.png" });
    await click("AI 评画");
    await page
      .locator(".repaint [role=alert]")
      .filter({ hasText: "评画额度不足。" })
      .waitFor();
    assert.equal(reviews.length, 2);
    assert.deepEqual(await hash(art), second);

    // A new upload is a separate history, even for identical file bytes.
    // If saving the first painting fails, the very next comparison should
    // still offer that painting for download during this session.
    await page
      .locator("header")
      .getByRole("button", { name: "模型设置" })
      .click();
    await page.getByLabel("分析模型").selectOption("local");
    await click("完成");
    await click("返回首页");
    await click("示例 · 湖光山色");
    await ready();
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === "works" && args[0].paint) {
          IDBObjectStore.prototype.put = put;
          throw new DOMException("Full", "QuotaExceededError");
        }
        return put.apply(this, args);
      };
    });
    await click("绘制本地习作");
    await page.getByText(/未能保存。请直接下载作品/).waitFor();
    const missing = await hash(art);
    await click("对比版本");
    await page.getByText(/还没有其他版本/).waitFor();
    await click("关闭");
    await click("画风不准确");
    await click("从原照重画习作");
    await page.getByText(/本版已应用/).waitFor();
    await ready();
    await click("对比版本");
    await page.getByLabel("选择对比版本").waitFor();
    assert.equal(await page.locator("dialog option").count(), 1);
    assert.match(await page.locator("dialog option").innerText(), /未保存/);
    assert.deepEqual(await hash(older), missing);
    assert.deepEqual(errors, []);
    console.log(
      "Passed targeted redraw, version grouping, backup, opt-in review and failed review recovery.",
    );
  } catch (e) {
    await page
      .screenshot({ path: dir + "/feedback-failed.png", fullPage: true })
      .catch(() => {});
    throw e;
  } finally {
    await page.close();
  }
}
