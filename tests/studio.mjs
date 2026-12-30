import { chromium } from "playwright-core";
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
await page.route("**/api/paint", (route) => {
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
  await page.locator(".match").getByText("江南春霭").waitFor();
  await click("绘制本地习作");
  await ready();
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
  const lang = page.locator(".controls select").nth(1);
  for (const language of ["fr", "en", "ja", "zh"]) {
    await lang.selectOption(language);
    await page.waitForTimeout(350);
    await click("查看出处");
    assert.match(
      await page.locator("dialog a").getAttribute("href"),
      /^https:\/\//,
    );
    await click("关闭");
  }
  await click("换一首");
  await page.locator(".controls select").last().selectOption("arch");
  await page.getByLabel("取景缩放").fill("1.55");
  const b = await page.locator(".poster-preview").boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 50, b.y + b.height / 2 + 5, {
    steps: 5,
  });
  await page.mouse.up();
  await page.waitForTimeout(430);
  await click("保存到画廊");
  await click("我的画廊");
  await page.waitForSelector(".item");
  assert.equal(await page.locator(".item").count(), 2);
  await page.reload({ waitUntil: "networkidle" });
  await click("我的画廊");
  await page.locator(".thumb").first().click();
  await ready();
  assert.equal(await page.getByLabel("取景缩放").inputValue(), "1.55");
  const output = page.waitForEvent("download");
  await click("导出高清海报");
  const path = await (await output).path();
  const png = readFileSync(path);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [2250, 3000]);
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
} catch (e) {
  await page.screenshot({ path: dir + "/failed.png", fullPage: true });
  console.error(issues);
  throw e;
} finally {
  await browser.close();
}
