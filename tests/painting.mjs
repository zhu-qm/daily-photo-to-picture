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
  let illustrations = 0;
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
  // A stand-in with a white surround exercises paper removal without a paid request.
  await page.route("**/api/illustrate", async (route) => {
    const bytes = route.request().postDataBuffer();
    assert.ok(
      bytes.includes(readFileSync("public/samples/street-impasto.png")),
    );
    assert.ok(!bytes.includes(Buffer.from("No. 17")));
    illustrations++;
    if (illustrations === 2 || illustrations === 3)
      return route.fulfill({
        status: 502,
        json: { detail: "云端未返回插画，已保留上一版。" },
      });
    const png = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 180;
      const g = c.getContext("2d");
      g.fillStyle = "white";
      g.fillRect(0, 0, 180, 180);
      g.fillStyle = "teal";
      g.beginPath();
      g.arc(90, 90, 45, 0, Math.PI * 2);
      g.fill();
      return c.toDataURL().split(",")[1];
    });
    return route.fulfill({
      contentType: "image/png",
      body: Buffer.from(png, "base64"),
    });
  });
  const posterPixels = async () => {
    await page.locator(".poster-controls .primary:enabled").waitFor();
    return page.locator(".poster-preview img").evaluate(async (img) => {
      await img.decode();
      const c = document.createElement("canvas");
      c.width = 900;
      c.height = 1200;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const checksum = async (y) =>
        Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              g.getImageData(0, y, 900, 600).data,
            ),
          ),
        );
      return [await checksum(0), await checksum(600)];
    });
  };
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    );
    await page.screenshot({ path: dir + "/" + name + ".png", fullPage: true });
  };
  try {
    await page.goto(base, { waitUntil: "networkidle" });
    const cards = page.locator(".style-list button");
    const oil = cards.filter({ hasText: "厚涂油画" });
    await oil.waitFor();
    assert.equal(await cards.count(), 11);
    assert.equal(await page.getByRole("button", { name: /厚涂/ }).count(), 1);
    await oil.click();
    assert.equal(await page.locator("dialog").count(), 0);
    await click("示例 · 城市天际线");
    await page.locator(".controls .match").waitFor();
    await page.locator(".match").getByText("冬晨的蒙马特大道").waitFor();
    assert.equal(await oil.getAttribute("aria-pressed"), "true");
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
    await click("用这幅画做海报");
    const local = await posterPixels();
    await click("查看画作");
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
    assert.equal(await oil.getAttribute("aria-pressed"), "true");
    await click("用这幅画做海报");
    const edited = await posterPixels();
    assert.deepEqual(edited[0], local[0]);
    assert.notDeepEqual(edited[1], local[1]);
    assert.equal(illustrations, 0);
    await page.getByLabel("海报题字").fill("No. 17");
    const lettered = await posterPixels();
    await click("用 OpenAI 重新画插画");
    await page.getByText("恢复本地插画").waitFor();
    const refined = await posterPixels();
    assert.deepEqual(refined[0], local[0]);
    assert.notDeepEqual(refined[1], lettered[1]);
    await click("用 OpenAI 重新画插画");
    await page
      .locator(".error")
      .getByText(/保留上一版/)
      .waitFor();
    assert.deepEqual(await posterPixels(), refined);
    await click("恢复本地插画");
    assert.deepEqual(await posterPixels(), lettered);
    assert.equal(illustrations, 2);
    assert.equal(edits, 1);
    await click("返回首页");
    await click("艺术转绘");
    await oil.click();
    await click("示例 · 城市天际线");
    await page.locator(".controls .match").waitFor();
    await page.getByLabel("转绘模型").selectOption("local");
    await click("绘制本地习作");
    await page
      .locator(".used")
      .getByText(/本地画笔习作.*厚涂油画/)
      .waitFor();
    await click("用这幅画做海报");
    const beforePair = await posterPixels();
    const pairButton = "用 OpenAI 重绘原照和插画 · 2 次";
    assert.deepEqual([edits, illustrations], [1, 2]);
    await click(pairButton);
    await page
      .locator(".error")
      .getByText(/单独重画插画/)
      .waitFor();
    assert.deepEqual(await posterPixels(), beforePair);
    assert.deepEqual([edits, illustrations], [2, 3]);
    await click(pairButton);
    await page.getByText("恢复本地插画").waitFor();
    assert.deepEqual([edits, illustrations], [3, 4]);
    const fromPair = await posterPixels();
    assert.deepEqual(fromPair[0], beforePair[0]);
    assert.notDeepEqual(fromPair[1], beforePair[1]);
    await click("查看画作");
    await page
      .locator(".used")
      .getByText(/整幅重绘.*厚涂油画/)
      .waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "Unified style grid, local painting, photo kit, mocked full edit and recovery passed.",
    );
  } catch (e) {
    await page.screenshot({ path: dir + "/oil-failed.png", fullPage: true });
    throw e;
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
  }
}
