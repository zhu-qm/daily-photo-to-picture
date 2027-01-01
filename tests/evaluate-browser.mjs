// Replay the held-out pictures through the production upload and JPEG conversion.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";

const source = process.env.STUDIO_URL || "http://127.0.0.1:8766";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(source).hostname));
const executablePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
const data = JSON.parse(readFileSync("tests/scenes.json", "utf8")).filter(
  (r) => r[0] === "test",
);
const labels = JSON.parse(readFileSync("tests/art-topics.json", "utf8"));
const browser = await chromium.launch({ executablePath, headless: true });
const rows = [];
try {
  const page = await browser.newPage();
  await page.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== new URL(source).origin) return route.abort();
    if (
      req.method() === "GET" ||
      url.pathname === "/api/recommend" ||
      (url.pathname === "/api/analyze" &&
        req
          .postDataBuffer()
          ?.includes(Buffer.from('name="provider"\r\n\r\nlocal\r\n')))
    )
      return route.continue();
    return route.abort();
  });
  await page.goto(source, { waitUntil: "networkidle" });
  for (const [, category, label, slug, digest] of data) {
    const path = ".cache/scene/" + slug + ".jpg";
    assert.equal(
      createHash("sha256").update(readFileSync(path)).digest("hex"),
      digest,
    );
    const response = page.waitForResponse("**/api/recommend");
    await page.locator("input[type=file]").setInputFiles(path);
    const res = await response;
    const query = res.request().postDataJSON();
    assert.equal(query.style, "auto");
    assert.equal(query.subject, "");
    assert.equal(query.features.siglip2.length, 1024);
    const { match, candidates } = await res.json();
    const ids = candidates.map((m) => m.id);
    assert.equal(match.id, ids[0]);
    const buttons = page.locator(".reference-list button");
    await buttons.nth(2).waitFor();
    assert.deepEqual(
      await buttons
        .locator("img")
        .evaluateAll((images) =>
          images.map((im) => Number(im.src.match(/\/art\/(\d+)\.jpg/)[1])),
        ),
      ids,
    );
    assert.deepEqual(
      await buttons
        .locator(".reference-image")
        .evaluateAll((images) => images.map((im) => im.dataset.basis)),
      candidates.map((m) => m.basis),
    );
    assert.ok(["内容", "局部"].includes(match.basis));
    assert.deepEqual(
      candidates.slice(1).map((m) => m.basis),
      ["构图", "意境"],
    );
    const position = ids.findIndex((id) => labels[id].includes(label)) + 1;
    rows.push([category, slug, query.scene || "仅光色", ...ids, position]);
    await page.getByRole("button", { name: "返回首页", exact: true }).click();
    await page.locator(".reference-list").waitFor({ state: "detached" });
  }
  const tally = (group) => [
    group.length,
    group.filter((r) => r.at(-1) === 1).length,
    group.filter((r) => r.at(-1) > 0).length,
  ];
  console.log("Browser N / top-1 / top-3", ...tally(rows));
  for (const key of new Set(rows.map((r) => r[0])))
    console.log(key, ...tally(rows.filter((row) => row[0] === key)));
  writeFileSync(
    ".cache/matching-browser.csv",
    "\uFEFF题材,图片编号,题材推断,首选,第二,第三,首个同题材位置（0为未命中）\n" +
      rows.map((row) => row.join(",")).join("\n") +
      "\n",
  );
} finally {
  await browser.close();
}
