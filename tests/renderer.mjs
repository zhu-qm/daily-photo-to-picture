import { chromium } from "playwright-core";
import { existsSync, readFileSync } from "node:fs";
import ts from "typescript";
const executablePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
export const startBrowser = () =>
  chromium.launch({ executablePath, headless: true });

export async function loadRenderer(browser, base) {
  const page = await browser.newPage();
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin === new URL(base).origin &&
      (/^\/api\/(catalog|analyze|recommend)$/.test(url.pathname) ||
        url.pathname.startsWith("/samples/") ||
        url.pathname.startsWith("/art/"))
    )
      return route.continue();
    return route.abort();
  });
  await page.goto(base + "/api/catalog");
  await page.evaluate(() => {
    window.modules = { idb: {} };
    window.require = (key) => window.modules[key];
  });
  for (const module of [
    "studio",
    "brushwork",
    "drawing",
    "composition",
    "pigment",
    "vignette",
  ]) {
    const path = (process.env.AUDIT_SRC || "app") + "/" + module + ".ts";
    if (!existsSync(path)) continue;
    const js = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.CommonJS,
      },
    }).outputText;
    await page.addScriptTag({
      content:
        "((exports)=>{" + js + "})(window.modules['./" + module + "']={})",
    });
  }
  return page;
}
