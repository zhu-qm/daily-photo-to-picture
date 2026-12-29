import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Only the deliberately mocked image edit can reach /api/paint here.
export async function verifyPainting(browser, base, dir) {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 940 },
  });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const errors = [];
  let edits = 0;
  page.setDefaultTimeout(16000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (!localStorage.getItem("studio-vision")) {
      localStorage.setItem("studio-vision", "local");
      localStorage.setItem("studio-image", "local");
    }
  });
  await page.route("**/api/settings", async (route) => {
    const json = await (await route.fetch()).json();
    json.openai.ready = true;
    return route.fulfill({ json });
  });
  await page.route("**/api/analyze", (route) =>
    route
      .request()
      .postDataBuffer()
      .includes(Buffer.from('name="provider"\r\n\r\nlocal\r\n'))
      ? route.continue()
      : route.abort(),
  );
  await page.route("**/api/paint", (route) => {
    const body = route.request().postDataBuffer();
    assert.ok(body.includes(Buffer.from('name="style"\r\n\r\nimpasto\r\n')));
    assert.ok(body.includes(Buffer.from('name="provider"\r\n\r\nopenai\r\n')));
    edits++;
    return route.fulfill({
      contentType: "image/png",
      path: "public/samples/street-impasto.png",
    });
  });
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    );
    await page.screenshot({ path: dir + "/" + name + ".png", fullPage: true });
  };
  try {
    await page.goto(base, { waitUntil: "networkidle" });
    await click("看厚涂对比");
    await page
      .locator("dialog .viewer>img")
      .first()
      .evaluate((img) => img.decode());
    await page.getByLabel("原图对比位置").fill("28");
    await shot("oil-demo");
    await click("看完整画作");
    assert.equal(await page.locator(".comparison").count(), 0);
    await click("选用厚涂油画");
    await click("示例 · 城市天际线");
    await page.locator(".controls .match").waitFor();
    await page.locator(".match").getByText("冬晨的蒙马特大道").waitFor();
    assert.equal(
      await page.locator(".impasto").getAttribute("aria-pressed"),
      "true",
    );
    const kit = page.waitForEvent("download");
    await click("下载重绘素材");
    const archive = await kit;
    assert.match(archive.suggestedFilename(), /\.zip$/);
    assert.ok(
      readFileSync(await archive.path()).includes(Buffer.from("prompt.txt")),
    );
    await click("绘制本地习作");
    await page
      .locator(".used")
      .getByText(/本地画笔习作.*厚涂油画/)
      .waitFor();
    const viewer = page.locator(".viewer>img").first();
    await viewer.evaluate((img) => img.decode());
    await page.locator(".wait").waitFor({ state: "hidden" });
    assert.equal(edits, 0);
    await shot("oil-study");
    const before = await viewer.getAttribute("src");
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("oil-mobile");
    await page.getByLabel("转绘模型").selectOption("openai");
    await click("从原照再次重绘");
    await page
      .locator(".used")
      .getByText(/整幅重绘.*厚涂油画/)
      .waitFor();
    await page.locator(".wait").waitFor({ state: "hidden" });
    assert.notEqual(await viewer.getAttribute("src"), before);
    const size = await viewer.evaluate(
      async (img) => (await (await fetch(img.src)).blob()).size,
    );
    assert.equal(
      size,
      readFileSync("public/samples/street-impasto.png").length,
    );
    await page.reload({ waitUntil: "networkidle" });
    await click("我的画廊");
    await page.locator(".thumb").first().click();
    await page
      .locator(".used")
      .getByText(/整幅重绘.*厚涂油画/)
      .waitFor();
    assert.equal(
      await page.locator(".impasto").getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(edits, 1);
    assert.deepEqual(errors, []);
    console.log(
      "Impasto sample, local painting, photo kit, mocked full edit and recovery passed.",
    );
  } catch (e) {
    await page.screenshot({ path: dir + "/oil-failed.png", fullPage: true });
    throw e;
  } finally {
    await page.close();
  }
}
