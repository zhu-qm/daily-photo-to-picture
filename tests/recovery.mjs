import assert from "node:assert/strict";
import { verifyCloudGallery } from "./gallery.mjs";

// Use a deliberately contradictory diagnosis to catch leaks between providers.
// No real cloud endpoint is reachable from these tests.
export async function verifyRecovery(browser, base) {
  for (const trial of ["pin-refresh-error", "return-local", "pin-draft"]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    let payload,
      sent = [],
      first,
      last,
      blocked = false;
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const click = async (name) => btn(name).first().click();
    const title = async () => page.locator(".match strong").innerText();
    await page.route("**/api/**", async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path.endsWith("/settings")) {
        const res = await route.fetch();
        const json = await res.json();
        json.deepseek.ready = true;
        json.openai.ready = false;
        return route.fulfill({ json });
      }
      if (req.method() === "GET") return route.continue();
      if (path.endsWith("/analyze")) {
        if (
          req
            .postDataBuffer()
            .includes(Buffer.from('name="provider"\r\n\r\nlocal\r\n'))
        ) {
          const r = await route.fetch();
          payload = await r.json();
          sent.push("local");
          return route.fulfill({ response: r });
        }
        sent.push("cloud-stub");
        return route.fulfill({
          json: {
            ...payload,
            provider: "deepseek",
            scene: null,
            model: "mock",
            focus: [0.12, 0.18],
            tags: ["猫", "宠物", "动物"],
          },
          headers: { "X-Paint-Reservation": "hold" },
        });
      }
      if (path.endsWith("/recommend")) {
        if (blocked)
          return route.fulfill({
            status: 503,
            json: { detail: "推荐刷新失败" },
          });
        const q = req.postDataJSON();
        last = q.tags;
        return route.continue();
      }
      if (path.endsWith("/paint-kit")) return route.continue();
      if (path.endsWith("/paint")) {
        sent.push(
          "paint-stub:" +
            req
              .postDataBuffer()
              .toString("latin1")
              .match(/name="work_id"\r\n\r\n(\d+)/)[1],
        );
        return route.fulfill({
          json: {
            model: "mock",
            guide: {
              palette: [
                [20, 35, 105],
                [96, 120, 222],
                [192, 212, 250],
              ],
              strength: 0.48,
              stroke: 1.1,
              direction: "contour",
            },
          },
        });
      }
      if (path.endsWith("/cancel-paint")) return route.fulfill({ status: 204 });
      return route.abort();
    });
    await page.goto(base, { waitUntil: "networkidle" });
    await page
      .locator("input[type=file]")
      .setInputFiles("public/samples/lake.jpg");
    await page.locator(".match").waitFor();
    first = await title();
    if (trial !== "return-local")
      await page.locator(".reference-list button").nth(1).click();
    const pick = await title();
    const submit = page.locator("#paint-submit");
    const slider = page.getByRole("slider", { name: "主体保真度" });
    const id = (
      await page
        .locator('.reference-list [aria-pressed="true"] img')
        .getAttribute("src")
    ).match(/(\d+)\.jpg/)[1];
    if (trial === "pin-draft") {
      await slider.fill("80");
      await click("调整主体");
      await page.locator(".focus-image").click({ position: { x: 30, y: 30 } });
      await click("应用选区");
      await click("我的画廊");
      await page.locator(".thumb").first().waitFor();
      blocked = true;
      await page.reload({ waitUntil: "networkidle" });
      await click("我的画廊");
      assert.equal(await page.locator(".thumb").count(), 1);
      await page.locator(".thumb").first().click();
      await btn("恢复智能匹配").waitFor();
      assert.equal(await title(), pick);
      assert.notEqual(first, pick);
      assert.equal(await slider.inputValue(), "80");
      assert.match(
        await page.locator(".focus-control").innerText(),
        /手动.*左上/,
      );
      // The restored reference alone must suffice, even if there has
      // never been a successful recommendation in this browser session.
      await page.locator(".recommendation-error").waitFor();
      assert.equal(await page.locator(".reference-list").count(), 0);
      assert.ok(await submit.isEnabled());
      const [kit, archive] = await Promise.all([
        page.waitForRequest("**/api/paint-kit"),
        page.waitForEvent("download"),
        click("下载重绘素材"),
      ]);
      assert.match(archive.suggestedFilename(), /\.zip$/);
      assert.equal(await archive.failure(), null);
      assert.ok(
        kit
          .postDataBuffer()
          .includes(Buffer.from('name="work_id"\r\n\r\n' + id + "\r\n")),
      );
      await verifyCloudGallery(browser, base, page);
      assert.deepEqual(sent, ["local"]);
      await page.close();
      continue;
    }
    if (trial === "pin-refresh-error") blocked = true;
    await submit.click();
    const used = page.locator(".used");
    await used.waitFor();
    const idle = () => page.locator(".wait").waitFor({ state: "hidden" });
    await idle();
    if (blocked) {
      const error = page.locator(".recommendation-error");
      await error.waitFor();
      assert.match(await error.innerText(), /推荐刷新失败/);
      assert.equal(await submit.isDisabled(), false);
      assert.equal(await title(), pick);
      assert.ok((await used.innerText()).includes(pick));
      await submit.click();
      await idle();
      assert.deepEqual(sent, [
        "local",
        "cloud-stub",
        "paint-stub:" + id,
        "paint-stub:" + id,
      ]);
      blocked = false;
      const retry = page.waitForResponse("**/api/recommend");
      await click("重试匹配");
      assert.ok((await retry).ok());
      await error.waitFor({ state: "hidden" });
      assert.equal(await title(), pick);
      blocked = true;
      await page
        .locator(".controls label select")
        .first()
        .selectOption({ label: "人物" });
      await error.waitFor();
      assert.equal(await page.locator(".match").count(), 0);
      assert.ok(await submit.isDisabled());
      assert.equal(sent.length, 4);
    } else {
      const cloud = await title();
      assert.notEqual(cloud, first);
      assert.ok(last.includes("猫"));
      const switchTo = async (value) => {
        await page.locator("header [aria-label='模型设置']").click();
        await page
          .locator("dialog [aria-label='分析模型']")
          .selectOption(value);
        await page
          .locator("dialog [aria-label='转绘模型']")
          .selectOption("local");
        await click("完成");
        await page.locator(".match").waitFor();
      };
      await switchTo("local");
      assert.deepEqual(last, payload.tags);
      assert.equal(await title(), first);
      await submit.click();
      await used.getByText(/本地画笔习作/).waitFor();
      await idle();
      assert.ok((await used.innerText()).includes(first));
      await switchTo("deepseek");
      assert.equal(await title(), cloud);
      assert.deepEqual(sent.slice(0, 2), ["local", "cloud-stub"]);
      assert.equal(sent.length, 3);
    }
    await page.close();
  }
  console.log(
    "Recovery: pinned redraw and retry, provider isolation, draft selection, focus and slider verified.",
  );
}
