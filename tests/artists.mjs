import assert from "node:assert/strict";
import { verifyCloudGallery } from "./gallery.mjs";

export async function verifyArtists(browser, base, dir) {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 945 },
  });
  page.setDefaultTimeout(12000);
  const unexpected = [];
  await page.addInitScript(() => {
    localStorage.setItem("studio-vision", "local");
    localStorage.setItem("studio-image", "local");
  });
  await page.route("**/api/**", (route) => {
    const r = route.request();
    if (
      r.method() === "GET" ||
      r.url().endsWith("/recommend") ||
      r.url().endsWith("/paint-kit") ||
      (r.url().endsWith("/analyze") &&
        r
          .postDataBuffer()
          .includes(Buffer.from('name="provider"\r\n\r\nlocal\r\n')))
    )
      return route.continue();
    unexpected.push(r.url());
    return route.abort();
  });
  page.on("pageerror", (e) => unexpected.push(e.message));
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const ready = () => page.locator("#paint-submit:enabled").waitFor();
  const select = page.getByLabel("选择画家");
  const search = page.getByLabel("搜索画家或作品");
  const grid = page.locator(".artist-grid");
  const dialog = page.getByRole("dialog", { name: "按画家选原作" });
  const title = () => page.locator(".match strong").innerText();
  try {
    await page.goto(base, { waitUntil: "networkidle" });
    await click("示例 · 湖光山色");
    await ready();
    const first = await title();
    await click("按画家选");
    await select.selectOption("gogh");
    await page.evaluate(() => document.fonts.ready);
    await grid
      .locator("img")
      .evaluateAll((images) => Promise.all(images.map((im) => im.decode())));
    await dialog.screenshot({ path: dir + "/artists.png" });
    await search.fill("圣维克多山");
    assert.equal(await grid.locator("button").count(), 1);
    await grid.locator("button").click();
    assert.equal(await title(), "圣维克多山");
    assert.match(await page.locator(".brush-note").innerText(), /平行斜笔/);
    await page.locator(".match").click();
    await page.getByText("转绘用笔 · 平行斜笔").waitFor();
    await click("关闭");
    const [kit] = await Promise.all([
      page.waitForRequest("**/api/paint-kit"),
      click("下载重绘素材"),
    ]);
    assert.ok(
      kit
        .postDataBuffer()
        .includes(Buffer.from('name="work_id"\r\n\r\n135185\r\n')),
    );
    await click("恢复智能匹配");
    assert.equal(await title(), first);
    await page.setViewportSize({ width: 320, height: 790 });
    await page
      .locator(".style-list button")
      .filter({ hasText: "厚涂油画" })
      .click();
    await ready();
    await click("按画家选");
    await search.fill("霍默");
    await dialog.getByText(/没有找到/).waitFor();
    await search.fill("梵高");
    assert.ok((await grid.locator("button").count()) > 0);
    assert.equal(await grid.getByText("圣玛丽镇的街道").count(), 0);
    assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth));
    await dialog.screenshot({ path: dir + "/artists-small.png" });
    await grid.getByText("有柏树的麦田", { exact: true }).click();
    assert.match(await page.locator(".brush-note").innerText(), /顺形弧笔/);
    await page.locator("#paint-submit").click();
    await page
      .locator(".used")
      .getByText(/厚涂油画/)
      .waitFor();
    await page.locator(".wait").waitFor({ state: "hidden" });
    await page.reload({ waitUntil: "networkidle" });
    await click("我的画廊");
    await page.locator(".thumb").first().click();
    await ready();
    assert.equal(await title(), "有柏树的麦田");
    await verifyCloudGallery(browser, base, page);
    assert.deepEqual(unexpected, []);
    console.log(
      "Artist selection, search, medium limits, material export, gallery and ZIP restore passed.",
    );
  } finally {
    await page.close();
  }
}
