import assert from "node:assert/strict";
import { verifyCloudGallery } from "./gallery.mjs";
import { readFileSync } from "node:fs";

// Only the deliberately mocked image edit can reach /api/paint here.
export async function verifyPainting(browser, base, dir) {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 940 },
  });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const errors = [];
  const expression = page.getByRole("slider", { name: "转绘强度" });
  const fidelity = page.getByRole("slider", { name: "主体保真度" });
  const checkControls = (body, expectsRegion = true) => {
    assert.ok(body.includes(Buffer.from('name="expression"\r\n\r\n85\r\n')));
    assert.ok(body.includes(Buffer.from('name="fidelity"\r\n\r\n90\r\n')));
    const coordinates = body
      .toString("latin1")
      .match(/name="region"\r\n\r\n(\[.*?\])/);
    if (!expectsRegion) return assert.equal(coordinates, null);
    assert.ok(coordinates);
    const area = JSON.parse(coordinates[1]);
    assert.ok(
      area.every(
        (value, i) => Math.abs(value - [0.375, 0.375, 0.625, 0.625][i]) < 0.01,
      ),
    );
  };
  let editedReference;
  let edits = 0;
  let illustrations = 0;
  let blockPair = true;
  const cancelled = [];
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
  await page.route("**/api/cancel-illustration", (route) => {
    cancelled.push(route.request().postDataBuffer().toString());
    return route.fulfill({ status: 204 });
  });
  await page.route(/\/api\/(paint|paint-pair)$/, (route) => {
    checkControls(route.request().postDataBuffer());
    const pair = route.request().url().endsWith("paint-pair");
    const body = route.request().postDataBuffer();
    assert.ok(body.includes(Buffer.from('name="style"\r\n\r\nimpasto\r\n')));
    if (pair && blockPair) {
      blockPair = false;
      return route.fulfill({
        status: 429,
        json: { detail: "两步生成额度不足，未调用模型。" },
      });
    }
    if (!pair)
      assert.ok(
        body.includes(Buffer.from('name="provider"\r\n\r\nopenai\r\n')),
      );
    editedReference = body
      .toString("latin1")
      .match(/name="work_id"\r\n\r\n(\d+)/)[1];
    edits++;
    return route.fulfill({
      contentType: "image/png",
      headers: {
        "X-Painting-Focus": "[0.89,0.1]",
        ...(pair ? { "X-Illustration-Reservation": "hold-" + edits } : {}),
      },
      path: "public/samples/street-impasto.png",
    });
  });
  // A stand-in with a white surround exercises paper removal without a paid request.
  await page.route("**/api/illustrate", async (route) => {
    const bytes = route.request().postDataBuffer();
    checkControls(bytes, illustrations < 2);
    assert.ok(editedReference);
    assert.ok(
      bytes.includes(
        Buffer.from('name="work_id"\r\n\r\n' + editedReference + "\r\n"),
      ),
    );
    assert.ok(
      bytes.includes(readFileSync("public/samples/street-impasto.png")),
    );
    assert.ok(!bytes.includes(Buffer.from("No. 17")));
    illustrations++;
    if (illustrations >= 3)
      assert.ok(bytes.includes(Buffer.from("hold-" + edits)));
    else assert.ok(!bytes.includes(Buffer.from('name="reservation"')));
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
  // No manual save: reload immediately after the "saved" state becomes
  // visible, then verify the actual IndexedDB data by reopening the poster.
  async function reopenPoster(caption, pixels, paired) {
    await page.getByRole("button", { name: "已保存", exact: true }).waitFor();
    const calls = [edits, illustrations];
    await page.reload({ waitUntil: "networkidle" });
    const rows = await page.evaluate(async () => {
      const database = await new Promise((ok) => {
        const req = indexedDB.open("daily-art");
        req.onsuccess = () => ok(req.result);
      });
      const all = await new Promise((ok) => {
        const req = database.transaction("works").objectStore("works").getAll();
        req.onsuccess = () => ok(req.result);
      });
      database.close();
      return all
        .sort((a, b) => b.time - a.time)
        .map((e) => ({
          id: e.id,
          source: e.source,
          mode: e.mode,
          caption: e.caption,
          cloud: e.illustration?.cloud === true,
          painting: e.paint?.image?.size,
        }));
    });
    assert.equal(rows[0].caption, caption);
    assert.equal(rows[0].mode, "poster");
    assert.ok(rows[0].cloud);
    if (paired) {
      assert.equal(rows[1].mode, "paint");
      assert.equal(rows[1].source, rows[0].source);
      assert.notEqual(rows[1].id, rows[0].id);
      assert.equal(rows[1].painting, rows[0].painting);
    }
    await click("我的画廊");
    await page.locator(".thumb").first().click();
    await page.getByText("恢复本地插画").waitFor();
    assert.equal(await page.getByLabel("海报题字").inputValue(), caption);
    assert.deepEqual(await posterPixels(), pixels);
    await page.getByRole("button", { name: "已保存", exact: true }).waitFor();
    assert.deepEqual([edits, illustrations], calls);
  }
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
    assert.equal(await expression.inputValue(), "60");
    assert.equal(await fidelity.inputValue(), "75");
    await expression.fill("0");
    await fidelity.fill("100");
    await click("恢复默认");
    assert.equal(await expression.inputValue(), "60");
    assert.equal(await fidelity.inputValue(), "75");
    await expression.fill("85");
    await fidelity.fill("90");
    await click("调整主体");
    await page.locator(".focus-image").click();
    await click("应用选区");
    const alt = page.locator(".reference-list button").nth(1);
    await alt.click();
    const altId = (await alt.locator("img").getAttribute("src")).match(
      /(\d+)\.jpg/,
    )[1];
    const kitRequest = page.waitForRequest("**/api/paint-kit");
    const kit = page.waitForEvent("download");
    await click("下载重绘素材");
    checkControls((await kitRequest).postDataBuffer());
    assert.ok(
      (await kitRequest)
        .postDataBuffer()
        .includes(Buffer.from('name="work_id"\r\n\r\n' + altId + "\r\n")),
    );
    await click("恢复智能匹配");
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
    assert.equal(await expression.inputValue(), "85");
    assert.equal(await fidelity.inputValue(), "90");
    // Unsaved controls are for the next full redraw, never the current poster.
    await expression.fill("15");
    await page.getByText(/新参数将在重画时生效/).waitFor();
    assert.deepEqual([edits, illustrations], [1, 0]);
    await click("用这幅画做海报");
    const edited = await posterPixels();
    assert.deepEqual(edited[0], local[0]);
    assert.notDeepEqual(edited[1], local[1]);
    assert.equal(illustrations, 0);
    // The image model recomposed the scene. The recovered work has its own
    // focus, and a fresh selection on that painting is still respected.
    assert.match(
      await page.locator(".focus-control").innerText(),
      /自动.*右上/,
    );
    await click("调整主体");
    await page.locator(".focus-dot").waitFor();
    await page.locator(".focus-image").click();
    await click("应用选区");
    await page.getByLabel("海报题字").fill("No. 17");
    const lettered = await posterPixels();
    await click("用 OpenAI 重新画插画");
    await page.getByText("恢复本地插画").waitFor();
    const refined = await posterPixels();
    assert.deepEqual(refined[0], local[0]);
    assert.notDeepEqual(refined[1], lettered[1]);
    await reopenPoster("No. 17", refined, false);
    await click("调整主体");
    await page.locator(".focus-image img[alt='转绘作品']").waitFor();
    await page.locator(".focus-box").waitFor();
    await click("恢复自动");
    await click("应用选区");
    await page.getByText(/已保留云端插画/).waitFor();
    assert.deepEqual(await posterPixels(), refined);
    assert.deepEqual([edits, illustrations], [1, 1]);
    // Reopen the exact saved coordinates. A second tap in a differently
    // sized viewport would pick a subtly different point.
    await reopenPoster("No. 17", refined, false);
    assert.match(await page.locator(".focus-control").innerText(), /手动/);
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
    await expression.fill("85");
    await fidelity.fill("90");
    await click("调整主体");
    await page.locator(".focus-image").click();
    await click("应用选区");
    await click("绘制本地习作");
    await page
      .locator(".used")
      .getByText(/本地画笔习作.*厚涂油画/)
      .waitFor();
    await click("用这幅画做海报");
    await page.getByLabel("海报题字").fill("岸边\nNo. 25");
    await page.getByRole("slider", { name: "插画大小" }).fill("0.85");
    await page.getByLabel("原照取景").selectOption("cover");
    const beforePair = await posterPixels();
    const pairButton = "用 OpenAI 重绘原照和插画 · 2 次";
    assert.deepEqual([edits, illustrations], [1, 2]);
    await click(pairButton);
    await page
      .locator(".error")
      .getByText(/额度不足/)
      .waitFor();
    assert.deepEqual([edits, illustrations], [1, 2]);
    assert.deepEqual(await posterPixels(), beforePair);
    await click(pairButton);
    await page
      .locator(".error")
      .getByText(/单独重画插画/)
      .waitFor();
    assert.deepEqual(await posterPixels(), beforePair);
    assert.deepEqual([edits, illustrations], [2, 3]);
    assert.equal(cancelled.length, 1);
    assert.match(cancelled[0], /hold-2/);
    await click(pairButton);
    await page.getByText("恢复本地插画").waitFor();
    assert.deepEqual([edits, illustrations], [3, 4]);
    const fromPair = await posterPixels();
    assert.deepEqual(fromPair[0], beforePair[0]);
    assert.notDeepEqual(fromPair[1], beforePair[1]);
    await reopenPoster("岸边\nNo. 25", fromPair, true);
    assert.match(
      await page.locator(".focus-control").innerText(),
      /自动.*右上/,
    );
    assert.equal(
      await page.getByRole("slider", { name: "插画大小" }).inputValue(),
      "0.85",
    );
    assert.equal(await page.getByLabel("原照取景").inputValue(), "cover");
    await page.getByLabel("海报题字").fill("修改后的题字");
    await page
      .getByRole("button", { name: "保存到画廊", exact: true })
      .waitFor();
    await click("查看画作");
    await page
      .locator(".used")
      .getByText(/整幅重绘.*厚涂油画/)
      .waitFor();
    await verifyCloudGallery(browser, base, page);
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
