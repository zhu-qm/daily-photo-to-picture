import { chromium } from "playwright-core";
import { verifyArtists } from "./artists.mjs";
import { verifyRecovery } from "./recovery.mjs";
import { verifyFeedback } from "./feedback.mjs";
import { verifyFocus } from "./focus.mjs";
import { verifyGallery } from "./gallery.mjs";
import { verifyDeepSeek } from "./deepseek.mjs";
import { verifyPainting } from "./painting.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
const executablePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
const base = process.env.STUDIO_URL || "http://127.0.0.1:8766";
const dir = ".cache/ui";
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
const issues = [];
let submitted = 0;
page.setDefaultTimeout(18000);
page.on("pageerror", (e) => issues.push(e.message));
page.on("response", (r) => {
  if (r.status() >= 400) issues.push(r.url() + " " + r.status());
});
// Explicitly isolate the local-only tests even when the server has live API keys.
await page.addInitScript(() => {
  for (const k of ["vision", "image"])
    localStorage.setItem("studio-" + k, "local");
});
await page.route(/\/api\/(paint|paint-pair|illustrate)$/, (route) => {
  issues.push("Unexpected paid request");
  route.abort();
});
await page.route("**/api/analyze", (route) => {
  const bytes = route.request().postDataBuffer();
  if (!bytes?.includes(Buffer.from('name="provider"\r\n\r\nlocal'))) {
    issues.push("Nonlocal analysis");
    return route.abort();
  }
  submitted++;
  return route.continue();
});
const button = (name) => page.getByRole("button", { name, exact: true });
const click = (name) => button(name).click();
const styles = [
  "印象派",
  "中式水墨",
  "文艺复兴",
  "巴洛克",
  "浮世绘",
  "包豪斯",
  "几何抽象",
  "复古未来",
  "厚涂油画",
  "水彩",
  "钢笔速写",
];
async function shot(name) {
  await page.waitForTimeout(530);
  await page.evaluate(() => document.fonts.ready);
  assert.equal(
    await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
    true,
  );
  await page.screenshot({ path: dir + "/" + name + ".png", fullPage: true });
}
async function ready() {
  await page.locator(".wait").waitFor({ state: "hidden" });
  await page.locator(".controls .primary:enabled").waitFor();
  assert.equal(await page.locator(".error").count(), 0);
}
// Read the actual exported pixels. On the 3:2 lake, the last row of the
// upper half contains the shoreline; the very next row must be empty paper.
async function checkPoster(png, w, h) {
  const stats = await page.evaluate(
    async (src) => {
      const im = await createImageBitmap(await (await fetch(src)).blob());
      const c = document.createElement("canvas"),
        g = c.getContext("2d");
      const w = (c.width = im.width),
        h = (c.height = im.height);
      g.drawImage(im, 0, 0);
      const data = g.getImageData(0, 0, w, h).data;
      let shore = 0,
        paper = 0,
        mark = 0,
        minX = w,
        maxX = 0,
        minY = h,
        maxY = 0;
      for (let y = h / 2 - 1; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = 4 * (y * w + x);
          if (data[i] + data[i + 1] + data[i + 2] < 624) {
            if (y === h / 2 - 1) shore++;
            else if (y < h * 0.56) paper++;
            else if (y < h * 0.89) {
              minX = Math.min(x, minX);
              maxX = Math.max(x, maxX);
              minY = Math.min(y, minY);
              maxY = Math.max(y, maxY);
              mark++;
            }
          }
        }
      return {
        w,
        h,
        shore,
        paper,
        mark,
        cx: (minX + maxX) / (2 * w),
        cy: (minY + maxY) / (2 * h),
        width: (maxX - minX) / w,
      };
    },
    "data:image/png;base64," + png.toString("base64"),
  );
  assert.deepEqual([stats.w, stats.h], [w, h]);
  assert.ok(stats.shore > w * 0.6 && stats.paper === 0);
  assert.ok(stats.mark > w * h * 0.005 && stats.width < 0.6);
  assert.ok(
    Math.abs(stats.cx - 0.5) < 0.02 && Math.abs(stats.cy - 0.75) < 0.03,
  );
}
try {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".exhibit .print").waitFor();
  assert.deepEqual(
    await page.locator(".style-list button").allTextContents(),
    styles,
  );
  await shot("home");
  for (const style of styles) {
    await click(style);
    const art = page.locator(".exhibit .art-crop img");
    await art.evaluate((img) => img.decode());
    assert.equal(await page.locator("dialog").count(), 0);
  }
  await click("智能匹配");
  await click("下一幅");
  await click("欣赏馆藏原作");
  await page.getByText("画法观察").waitFor();
  await page.keyboard.press("Escape");
  await click("模型设置");
  await page.getByText("今日分析", { exact: false }).first().waitFor();
  await click("完成");
  await click("示例 · 湖光山色");
  await ready();
  const references = page.locator(".reference-list button");
  const current = page.locator(".match strong");
  assert.equal(await references.count(), 3);
  assert.equal(await current.innerText(), await references.first().innerText());
  await references.nth(1).click();
  assert.equal(await current.innerText(), await references.nth(1).innerText());
  await page.locator(".match").click();
  await page.getByText("画法观察").waitFor();
  await click("关闭");
  await click("恢复智能匹配");
  assert.equal(await current.innerText(), await references.first().innerText());
  await references.nth(2).click();
  await page
    .locator(".style-list button")
    .filter({ hasText: "中式水墨" })
    .click();
  await ready();
  assert.equal(await button("恢复智能匹配").count(), 0);
  assert.equal(await current.innerText(), await references.first().innerText());
  await references.nth(1).press("Enter");
  const chosen = await current.innerText();
  assert.equal(chosen, await references.nth(1).innerText());
  await click("绘制本地习作");
  await ready();
  assert.ok((await page.locator(".used").innerText()).includes(chosen));
  await click("查看原作与画家简介");
  await shot("detail");
  await click("关闭");
  await click("对比原照");
  await page.getByLabel("原图对比位置").fill("32");
  await shot("compare");
  await click("关闭对比");
  await click("生活海报");
  await page.getByText("山居秋暝").waitFor();
  await ready();
  const link = await page.locator(".poster-preview img").getAttribute("src");
  for (const theme of ["松墨书房", "印象派", "暖白画廊"]) {
    await click("切换主题");
    await page.locator(".popover").getByText(theme).click();
    await shot("poster-" + theme);
    assert.equal(
      await page.locator(".poster-preview img").getAttribute("src"),
      link,
    );
  }
  const text = page.getByLabel("海报题字");
  assert.equal(await text.getAttribute("placeholder"), "空山新雨后");
  const lang = page.getByLabel("自动题字");
  for (const language of ["fr", "en", "ja", "zh"]) {
    await lang.selectOption(language);
    await page.waitForTimeout(350);
    assert.ok([...(await text.getAttribute("placeholder"))].length <= 10);
    await click("查看出处");
    assert.match(
      await page.locator("dialog a").getAttribute("href"),
      /^https:\/\//,
    );
    await click("关闭");
  }
  await click("换一句");
  await lang.selectOption("none");
  await ready();
  await page.getByText("当前无字，输入内容即可题字。").waitFor();
  await text.fill("春天\n清晨\n山水");
  assert.ok(await button("导出高清海报").isDisabled());
  await text.fill("空山微雨\nNo. 07");
  await page.getByLabel("原照取景").selectOption("cover");
  assert.equal(
    await page
      .locator(".poster-preview")
      .evaluate((el) => getComputedStyle(el).position),
    "relative",
  );
  await page.getByRole("slider", { name: "插画大小" }).fill("0.85");
  const b = await page.locator(".poster-preview").boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 4);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 50, b.y + b.height / 4 + 5, {
    steps: 5,
  });
  await page.mouse.up();
  // Wait for the actual render after dragging, including on a slow machine.
  await ready();
  const snapshot = () =>
    page.locator(".poster-preview img").evaluate(async (img) => {
      await img.decode();
      const bytes = await (await fetch(img.src)).arrayBuffer();
      return Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      );
    });
  const savedPoster = await snapshot();
  await click("保存到画廊");
  await click("我的画廊");
  await page.waitForSelector(".item");
  assert.equal(await page.locator(".item").count(), 2);
  await page.reload({ waitUntil: "networkidle" });
  await click("我的画廊");
  await page.locator(".thumb").first().click();
  await ready();
  assert.equal(
    await page.getByRole("slider", { name: "插画大小" }).inputValue(),
    "0.85",
  );
  assert.equal(await text.inputValue(), "空山微雨\nNo. 07");
  assert.equal(await page.getByLabel("原照取景").inputValue(), "cover");
  assert.deepEqual(await snapshot(), savedPoster);
  const small = page.waitForEvent("download");
  await click("下载小尺寸");
  await checkPoster(readFileSync(await (await small).path()), 1200, 1600);
  const output = page.waitForEvent("download");
  await click("导出高清海报");
  const path = await (await output).path();
  const png = readFileSync(path);
  await checkPoster(png, 2250, 3000);
  await click("我的画廊");
  await page.locator(".item .icon").first().click();
  await click("确认删除");
  await page.locator("dialog").waitFor({ state: "hidden" });
  await page.locator(".thumb").first().click();
  await page.locator(".used").waitFor();
  assert.equal(submitted, 1);
  await click("返回首页");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("mobile");
  await click("生活海报");
  await shot("mobile-poem");
  await click("试用花卉海报");
  await ready();
  await shot("mobile-poster");
  await page.locator(".poster-source img").waitFor();
  await click("返回首页");
  // The two small eyes and both paws were previously lost in a second
  // colour reduction and a hard centre crop. Inspect the saved transparent
  // illustration, independently of the paper, lettering and top photograph.
  await click("示例 · 猫");
  await ready();
  await page.getByLabel("自动题字").selectOption("none");
  await ready();
  await click("保存到画廊");
  await page.getByText("已保存", { exact: true }).waitFor();
  const cat = await page.evaluate(async () => {
    const db = await new Promise((ok, fail) => {
      const r = indexedDB.open("daily-art");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
    const rows = await new Promise((ok, fail) => {
      const r = db.transaction("works").objectStore("works").getAll();
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
    db.close();
    const entry = rows.find((r) => r.subject === "猫" && r.illustration);
    const im = await createImageBitmap(entry.illustration.image);
    const canvas = document.createElement("canvas"),
      g = canvas.getContext("2d");
    const w = (canvas.width = im.width),
      h = (canvas.height = im.height);
    g.drawImage(im, 0, 0);
    im.close();
    const pixels = g.getImageData(0, 0, w, h).data;
    const feature = (x, y, r) => {
      let light = 0,
        dark = 255,
        solid = 0,
        count = 0;
      for (let a = Math.floor((x - r) * w); a < (x + r) * w; a++) {
        for (let b = Math.floor((y - r) * h); b < (y + r) * h; b++) {
          const p = (b * w + a) * 4;
          count++;
          if (pixels[p + 3] < 220) continue;
          solid++;
          const Y = (pixels[p] + 2 * pixels[p + 1] + pixels[p + 2]) / 4;
          light = Math.max(light, Y);
          dark = Math.min(dark, Y);
        }
      }
      return { coverage: solid / count, contrast: light - dark };
    };
    return {
      aspect: w / h,
      eyes: [feature(0.44, 0.355, 0.03), feature(0.56, 0.355, 0.03)],
      body: [
        feature(0.37, 0.14, 0.018),
        feature(0.637, 0.17, 0.018),
        feature(0.5, 0.49, 0.04),
        feature(0.32, 0.85, 0.035),
        feature(0.66, 0.84, 0.03),
        feature(0.49, 0.89, 0.03),
      ],
    };
  });
  assert.ok(cat.aspect > 1.34 && cat.aspect < 1.72, JSON.stringify(cat));
  for (const f of cat.eyes)
    assert.ok(f.coverage > 0.95 && f.contrast > 115, JSON.stringify(cat));
  for (const f of cat.body) assert.ok(f.coverage > 0.88, JSON.stringify(cat));
  await shot("cat-poster");
  await click("返回首页");
  await click("艺术转绘");
  // An exported study must be painted on a fresh canvas. Input and sampling
  // canvases may read pixels, but must never be exported as the painting.
  await page.evaluate(() => {
    const drawn = new WeakSet();
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      drawn.add(this.canvas);
      return draw.apply(this, args);
    };
    const save = HTMLCanvasElement.prototype.toBlob;
    window.studySurfaces = [];
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      if (args[1] === "image/png") window.studySurfaces.push(!drawn.has(this));
      return save.apply(this, args);
    };
  });
  const files = [
    "lake",
    "street",
    "cat",
    "food",
    "portrait",
    "flowers",
    "architecture",
  ];
  const subjects = [
    "自然风光",
    "城市街景",
    "宠物",
    "美食",
    "人物",
    "生活静物",
    "建筑",
  ];
  for (const [idx, f] of files.entries()) {
    await page
      .locator("input[type=file]")
      .setInputFiles("public/samples/" + f + ".jpg");
    await ready();
    await page
      .locator(".controls select")
      .first()
      .selectOption({ label: subjects[idx] });
    await ready();
    assert.deepEqual(
      await page.locator(".style-list button").allTextContents(),
      styles,
    );
    const outputs = new Set();
    for (const [i, style] of styles.entries()) {
      await click(style);
      await ready();
      if (i == 7)
        await page.getByText("该流派暂缺", { exact: false }).first().waitFor();
      const old = await page.locator(".viewer>img").first().getAttribute("src");
      await page.locator(".controls .primary").click();
      await ready();
      await page.waitForFunction((src) => {
        const img = document.querySelector(".viewer>img");
        return img?.src !== src && img?.complete && img.naturalWidth > 0;
      }, old);
      const image = page.locator(".viewer>img").first();
      const bytes = await image.evaluate(async (img) => {
        const data = await (await fetch(img.src)).blob();
        return data.size;
      });
      assert.ok(bytes > 5000);
      outputs.add(bytes);
      assert.ok((await page.locator(".used").innerText()).includes(style));
      if (f === "portrait" && i === 2) {
        await click("对比原照");
        await shot("portrait");
        await click("关闭对比");
      }
    }
    assert.equal(outputs.size, styles.length);
    console.log(f, styles.length + " styles passed");
    await click("返回首页");
  }
  assert.deepEqual(issues, []);
  assert.deepEqual(
    await page.evaluate(() => window.studySurfaces),
    Array(files.length * styles.length).fill(true),
  );
  console.log(
    "Passed",
    files.length * styles.length,
    "fresh canvas renderings, themes, downloads, gallery and recovery.",
  );
  await verifyDeepSeek(browser, base, dir);
  await verifyPainting(browser, base, dir);
  await verifyGallery(browser, base, dir);
  await verifyFocus(browser, base, dir);
  await verifyArtists(browser, base, dir);
  await verifyRecovery(browser, base);
  await verifyFeedback(browser, base, dir);
} catch (e) {
  await page
    .screenshot({ path: dir + "/failed.png", fullPage: true })
    .catch(() => {});
  console.error(issues);
  throw e;
} finally {
  await browser.close();
}
