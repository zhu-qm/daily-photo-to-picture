import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ZipReader,
  Uint8ArrayReader,
  TextWriter,
} from "@zip.js/zip.js/lib/zip-core-custom.js";

// Compare the actual editable records and their image bytes, independently
// of the preview in the UI. Never touch a user's browser profile.
async function snapshot(page) {
  return page.evaluate(async () => {
    const read = (r) =>
      new Promise((ok, fail) => {
        r.onsuccess = () => ok(r.result);
        r.onerror = () => fail(r.error);
      });
    const db = await read(indexedDB.open("daily-art"));
    const t = db.transaction(["works", "photos"]);
    const [works, keys, photos] = await Promise.all([
      read(t.objectStore("works").getAll()),
      read(t.objectStore("photos").getAllKeys()),
      read(t.objectStore("photos").getAll()),
    ]);
    db.close();
    const hash = async (blob) =>
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
        ),
      );
    for (const item of works) {
      item.thumb = await hash(item.thumb);
      if (item.paint) item.paint.image = await hash(item.paint.image);
      if (item.illustration)
        item.illustration.image = await hash(item.illustration.image);
    }
    return JSON.parse(
      JSON.stringify({
        works: Object.fromEntries(works.map((e) => [e.id, e])),
        photos: Object.fromEntries(
          await Promise.all(
            photos.map(async (p, i) => [keys[i], await hash(p)]),
          ),
        ),
      }),
    );
  });
}

const button = (p, name) => p.getByRole("button", { name, exact: true });
const click = (p, name) => button(p, name).click();
const count = async (p, n) => {
  await p
    .locator(".gallery h1 small")
    .filter({ hasText: new RegExp("^" + n + " 件$") })
    .waitFor();
  assert.equal(await p.locator(".item").count(), n);
};
const save = async (p) => {
  const download = p.waitForEvent("download");
  await click(p, "导出备份");
  const result = await download;
  assert.match(result.suggestedFilename(), /画廊备份.*\.zip$/);
  return {
    name: "gallery.zip",
    mimeType: "application/zip",
    buffer: readFileSync(await result.path()),
  };
};

export async function verifyCloudGallery(browser, base, page) {
  await click(page, "我的画廊");
  const copy = await save(page);
  const original = await snapshot(page);
  const empty = await browser.newPage();
  const posted = [];
  await empty.route("**/api/**", (route) => {
    if (route.request().method() === "GET") return route.continue();
    posted.push(route.request().url());
    return route.abort();
  });
  try {
    await empty.goto(base, { waitUntil: "networkidle" });
    await click(empty, "我的画廊");
    await count(empty, 0);
    await empty.getByLabel("选择画廊备份").setInputFiles(copy);
    await click(empty, "确认导入");
    await count(empty, Object.keys(original.works).length);
    assert.deepEqual(await snapshot(empty), original);
    assert.deepEqual(posted, []);
  } finally {
    await empty.close();
  }
}

export async function verifyGallery(browser, base, dir) {
  const problems = [];
  async function separateBrowser(width) {
    const page = await browser.newPage({ viewport: { width, height: 864 } });
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => problems.push(error.message));
    await page.addInitScript(() => {
      for (const k of ["vision", "image"])
        localStorage.setItem("studio-" + k, "local");
    });
    await page.route("**/api/**", (route) => {
      const request = route.request();
      if (
        request.method() === "GET" ||
        request.url().endsWith("/recommend") ||
        (request.url().endsWith("/analyze") &&
          request
            .postDataBuffer()
            ?.includes(Buffer.from('name="provider"\r\n\r\nlocal')))
      )
        return route.continue();
      problems.push(request.url());
      return route.abort();
    });
    await page.goto(base, { waitUntil: "networkidle" });
    return page;
  }
  const first = await separateBrowser(1280);
  const next = await separateBrowser(390);
  const open = async (backup) => {
    const picker = next.waitForEvent("filechooser");
    await click(next, "导入备份");
    await (await picker).setFiles(backup);
    await next.locator("dialog, .error").first().waitFor();
  };
  const shot = async (p, file) => {
    await p.evaluate(() => document.fonts.ready);
    assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
    await p.screenshot({ path: dir + "/" + file + ".png", fullPage: true });
  };
  try {
    await click(first, "示例 · 湖光山色");
    await button(first, "绘制本地习作").waitFor();
    await click(first, "我的画廊");
    await count(first, 1);
    const draft = await save(first);
    await click(first, "艺术转绘");
    await first.getByRole("slider", { name: "转绘强度" }).fill("95");
    await first.getByRole("slider", { name: "主体保真度" }).fill("45");
    await click(first, "绘制本地习作");
    await click(first, "用这幅画做海报");
    await first.getByLabel("海报题字").fill("湖畔\nNo. 08");
    await first.getByLabel("原照取景").selectOption("cover");
    await first.getByRole("slider", { name: "插画大小" }).fill("0.85");
    await click(first, "保存到画廊");
    await click(first, "我的画廊");
    await count(first, 2);
    const original = await snapshot(first);
    const copy = await save(first);
    const reader = new ZipReader(new Uint8ArrayReader(copy.buffer), {
      useWebWorkers: false,
      checkCrc32: true,
    });
    const files = await reader.getEntries();
    assert.equal(
      files.filter((f) => f.filename.startsWith("photos/")).length,
      1,
    );
    const manifest = JSON.parse(
      await files
        .find((f) => f.filename === "gallery.json")
        .getData(new TextWriter()),
    );
    assert.equal(manifest.works.length, 2);
    assert.equal(manifest.version, 1);
    for (const work of manifest.works)
      assert.deepEqual(work.paint.controls, { expression: 95, fidelity: 45 });
    await reader.close();
    await click(next, "我的画廊");
    await count(next, 0);
    assert.ok(await button(next, "导出备份").isDisabled());
    await open(copy);
    await next.getByText(/将新增 2 件/).waitFor();
    await shot(next, "gallery-import-mobile");
    await click(next, "取消");
    await count(next, 0);
    await click(next, "返回创作空间");
    await click(next, "示例 · 猫");
    await button(next, "绘制本地习作").waitFor();
    await click(next, "我的画廊");
    await count(next, 1);
    const previous = await snapshot(next);
    const posted = [];
    next.on("request", (req) => {
      if (req.method() === "POST") posted.push(req.url());
    });
    const damaged = Buffer.from(copy.buffer);
    const i = damaged.indexOf(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert.ok(i > 0);
    damaged[i + 55] ^= 1;
    await open({ ...copy, buffer: damaged });
    await next.locator(".error[role=alert]").waitFor();
    assert.equal(await next.locator("dialog").count(), 0);
    await click(next, "关闭提示");
    assert.deepEqual(await snapshot(next), previous);
    // Simulate a write failure after the first new work and source were added.
    await open(copy);
    await next.evaluate(() => {
      let n = 0;
      const original = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function (...args) {
        if (this.name === "works" && ++n === 2) {
          IDBObjectStore.prototype.add = original;
          throw new DOMException("Full", "QuotaExceededError");
        }
        return original.apply(this, args);
      };
    });
    await click(next, "确认导入");
    await next.getByText(/浏览器空间不足，导入已撤销/).waitFor();
    assert.deepEqual(await snapshot(next), previous);
    await click(next, "关闭提示");
    await open(copy);
    await click(next, "确认导入");
    await count(next, 3);
    assert.deepEqual(await snapshot(next), {
      works: { ...original.works, ...previous.works },
      photos: { ...original.photos, ...previous.photos },
    });
    await open(copy);
    await next.getByText(/无需重复导入/).waitFor();
    await click(next, "返回画廊");
    await count(next, 3);
    assert.deepEqual(posted, []);
    await next.reload({ waitUntil: "networkidle" });
    await click(next, "我的画廊");
    await count(next, 3);
    await next.setViewportSize({ width: 1280, height: 850 });
    await shot(next, "gallery-backup");
    await next.getByRole("button", { name: /湖畔/ }).first().click();
    await button(next, "已保存").waitFor();
    assert.equal(
      await next.getByLabel("海报题字").inputValue(),
      "湖畔\nNo. 08",
    );
    assert.equal(await next.getByLabel("原照取景").inputValue(), "cover");
    assert.equal(
      await next.getByRole("slider", { name: "插画大小" }).inputValue(),
      "0.85",
    );
    await next.getByLabel("海报题字").fill("新题字");
    await click(next, "保存到画廊");
    await click(next, "我的画廊");
    await count(next, 4);
    await open(draft);
    await click(next, "确认导入");
    await count(next, 5);
    await open(draft);
    await next.getByText(/无需重复导入/).waitFor();
    await click(next, "返回画廊");
    await save(next);
    assert.deepEqual(problems, []);
    console.log(
      "Gallery ZIP: separate profiles, shared photo, cancellation, corruption, rollback, duplicate and revision merge, re-edit passed.",
    );
  } catch (error) {
    console.error(
      problems,
      await first.locator(".error").allTextContents(),
      await next.locator(".error").allTextContents(),
    );
    await shot(next, "gallery-failed").catch(() => {});
    throw error;
  } finally {
    await first.close();
    await next.close();
  }
}
