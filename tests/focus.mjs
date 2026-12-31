import assert from "node:assert/strict";

export async function verifyFocus(browser, base, dir) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    hasTouch: true,
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click();
  const image = page.locator(".focus-image");
  const box = page.locator(".focus-box");
  const errors = [];
  page.setDefaultTimeout(16000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    for (const key of ["vision", "image"])
      localStorage.setItem("studio-" + key, "local");
  });
  await page.route("**/api/**", (route) => {
    const r = route.request(),
      path = new URL(r.url()).pathname;
    if (
      r.method() === "GET" ||
      path === "/api/recommend" ||
      (path === "/api/analyze" &&
        r
          .postDataBuffer()
          .includes(Buffer.from('name="provider"\r\n\r\nlocal')))
    )
      return route.continue();
    errors.push(path);
    return route.abort();
  });
  async function open() {
    await click("调整主体");
    const photo = image.locator("img");
    await photo.evaluate((img) => img.decode());
    await image.scrollIntoViewIfNeeded();
    const bounds = await image.boundingBox();
    const visible = await photo.boundingBox();
    for (const key of ["x", "y", "width", "height"])
      assert.ok(Math.abs(bounds[key] - visible[key]) < 0.5);
    assert.ok(
      await page
        .locator("dialog")
        .evaluate((d) => d.scrollWidth <= d.clientWidth),
    );
    return image.boundingBox();
  }
  async function poster() {
    await page.locator(".poster-controls .primary:enabled").waitFor();
    return page.locator(".poster-preview img").evaluate(async (img) => {
      await img.decode();
      const c = document.createElement("canvas");
      c.width = 300;
      c.height = 400;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0, 300, 400);
      return [0, 200].map((y) =>
        ctx.getImageData(0, y, 300, 200).data.reduce((sum, v) => sum + v, 0),
      );
    });
  }
  try {
    await page.goto(base, { waitUntil: "networkidle" });
    await click("示例 · 猫");
    await page.locator(".controls .match").waitFor();
    const { x, y, width: w, height: h } = await open();
    await page.locator(".focus-dot").waitFor();
    // Reverse drag to include both ears and paws. The picture stays whole.
    await page.mouse.move(x + 0.77 * w, y + 0.97 * h);
    await page.mouse.down();
    await page.mouse.move(x + 0.16 * w, y + 0.05 * h, { steps: 9 });
    await page.mouse.up();
    const area = await box.boundingBox();
    assert.ok(
      Math.abs(area.width / w - 0.61) < 0.01 &&
        Math.abs(area.height / h - 0.92) < 0.01,
    );
    await page.mouse.move(5, 5);
    await page.evaluate(() => document.fonts.ready);
    await page.locator("dialog").screenshot({ path: dir + "/focus.png" });
    await page.mouse.move(area.x + area.width - 1, area.y + area.height - 1);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width - 42, area.y + area.height - 30, {
      steps: 3,
    });
    await page.mouse.up();
    const smaller = await box.boundingBox();
    assert.ok(
      smaller.width < area.width - 35 && smaller.height < area.height - 25,
    );
    await image.press("ArrowRight");
    assert.ok((await box.boundingBox()).x > area.x);
    await image.press("-");
    assert.ok((await box.boundingBox()).width < smaller.width);
    await click("取消");
    assert.match(await button("调整主体").innerText(), /自动/);
    await click("绘制本地习作");
    await page.locator(".used").waitFor();
    await click("用这幅画做海报");
    const before = await poster();
    await page.setViewportSize({ width: 320, height: 710 });
    const mobile = await open();
    // A 15px square is smaller than each handle's touch target.
    const startX = mobile.x + mobile.width / 2,
      startY = mobile.y + mobile.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 15, startY + 15, { steps: 3 });
    await page.mouse.up();
    const tiny = await box.boundingBox();
    const centerX = tiny.x + tiny.width / 2,
      centerY = tiny.y + tiny.height / 2;
    const touch = await page.context().newCDPSession(page);
    for (const offset of [0, 10, 20, 30, 40]) {
      await touch.send("Input.dispatchTouchEvent", {
        type: offset === 0 ? "touchStart" : "touchMove",
        touchPoints: [{ x: centerX + offset, y: centerY + offset }],
      });
    }
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await touch.detach();
    const moved = await box.boundingBox();
    for (const key of ["width", "height"])
      assert.ok(Math.abs(moved[key] - tiny[key]) < 1);
    for (const key of ["x", "y"])
      assert.ok(Math.abs(moved[key] - tiny[key] - 40) < 1);
    await page.touchscreen.tap(mobile.x + 7, mobile.y + 10);
    const marked = await box.boundingBox();
    assert.ok(
      Math.abs(marked.x - mobile.x) < 1 && Math.abs(marked.y - mobile.y) < 1,
    );
    await page.touchscreen.tap(
      mobile.x + mobile.width * 0.37,
      mobile.y + mobile.height * 0.19,
    );
    await page
      .locator("dialog")
      .screenshot({ path: dir + "/focus-mobile.png" });
    await click("应用选区");
    assert.match(await button("调整主体").innerText(), /手动.*上方/);
    const after = await poster();
    assert.equal(before[0], after[0]);
    assert.notEqual(before[1], after[1]);
    await click("保存到画廊");
    await button("已保存").waitFor();
    await page.reload({ waitUntil: "networkidle" });
    await click("我的画廊");
    await page.locator(".thumb").first().click();
    assert.deepEqual(await poster(), after);
    await open();
    assert.ok(Math.abs((await box.boundingBox()).width - marked.width) < 1);
    await click("恢复自动");
    await click("应用选区");
    assert.deepEqual(await poster(), before);
    await click("查看画作");
    assert.match(await button("调整主体").innerText(), /自动/);
    // Reopen a legacy local poster with a selection. The rebuilt draft
    // must be independently saveable and the old record must survive.
    await page.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const req = indexedDB.open("daily-art");
        req.onsuccess = () => resolve(req.result);
      });
      await new Promise((resolve, reject) => {
        const t = db.transaction("works", "readwrite");
        const works = t.objectStore("works"),
          req = works.getAll();
        req.onsuccess = () => {
          const entry = req.result.find((e) => e.illustration);
          entry.illustration.version = 4;
          works.put(entry);
        };
        t.oncomplete = resolve;
        t.onabort = reject;
      });
      db.close();
    });
    await click("我的画廊");
    await page.locator(".thumb").first().click();
    assert.deepEqual(await poster(), after);
    await click("保存到画廊");
    await button("已保存").waitFor();
    await click("我的画廊");
    await page.locator(".thumb").nth(2).waitFor();
    assert.equal(await page.locator(".thumb").count(), 3);
    assert.deepEqual(errors, []);
    console.log(
      "Subject selection, touch, keyboard, gallery restore and poster halves passed",
    );
  } finally {
    await page.close();
  }
}
