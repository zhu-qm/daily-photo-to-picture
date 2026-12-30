// Run against a local studio. Exercise the actual browser drawing functions,
// never send test photographs to an image or vision provider.
import { chromium } from "playwright-core";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import ts from "typescript";
const dir = process.env.AUDIT_DIR || ".cache/audit";
const base = process.env.STUDIO_URL || "http://127.0.0.1:8766";
const executablePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
const browser = await chromium.launch({ executablePath, headless: true });
mkdirSync(dir, { recursive: true });
try {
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
  const catalog = await page.evaluate(() =>
    fetch("/api/catalog").then((r) => r.json()),
  );
  const styles = [
    ...catalog.styles,
    ...["post", "modern"].map((id) => ({
      id,
      name: catalog.works.find((w) => w.style === id).movement,
    })),
  ];
  assert.equal(styles.length, 13);
  const scenes = [
    ["lake", "湖光山色"],
    ["street", "城市天际线"],
    ["cat", "猫"],
  ];
  const records = [];
  for (const [file, subject] of scenes) {
    const matches = await page.evaluate(
      async ({ file, subject, styles, catalog }) => {
        const { api, clean } = window.modules["./studio"];
        const photo = await clean(
          await (await fetch("/samples/" + file + ".jpg")).blob(),
        );
        window.photo = photo;
        const body = new FormData();
        body.append("file", photo, "sample.jpg");
        body.append("provider", "local");
        const { features, tags } = await (await api("analyze", body)).json();
        return Promise.all(
          styles.map(async ({ id }) => {
            // Two movements are only available via automatic matching. Force a
            // corresponding museum work here to exercise these internal branches.
            const extra = ["post", "modern"].includes(id);
            const style = extra ? "auto" : id;
            const { match } = await (
              await api("recommend", {
                features,
                tags,
                subject,
                style,
                language: "none",
              })
            ).json();
            if (extra && match.style !== id) {
              const work = catalog.works.find((w) => w.style === id);
              const art = new FormData();
              art.append(
                "file",
                await (await fetch(work.src)).blob(),
                "reference.jpg",
              );
              art.append("provider", "local");
              const { features: ref } = await (
                await api("analyze", art)
              ).json();
              return {
                style: id,
                id: work.id,
                palette: ref.palette,
                forced: true,
              };
            }
            return match;
          }),
        );
      },
      { file, subject, styles, catalog },
    );
    for (const [i, { id, name }] of styles.entries()) {
      if (
        process.env.AUDIT_ONLY &&
        !process.env.AUDIT_ONLY.split(",").includes(id)
      )
        continue;
      const match = matches[i];
      assert.equal(match.style, id);
      const pair = await page.evaluate(
        async ({ subject, match }) => {
          const { study } = window.modules["./pigment"];
          const { illustrate } = window.modules["./vignette"];
          const painting = await study(window.photo, match, undefined, [
            subject,
          ]);
          const drawing = await illustrate(
            painting,
            match.style,
            [subject],
            [0.5, 0.5],
            window.photo,
          );
          // A valid PNG can still be an empty or collapsed drawing. Check the
          // coarse structure within the pigment, excluding transparent paper.
          for (const blob of [painting, drawing]) {
            const img = await createImageBitmap(blob);
            const canvas = document.createElement("canvas");
            const g = canvas.getContext("2d");
            canvas.width = 36;
            canvas.height = 28;
            g.imageSmoothingQuality = "high";
            g.drawImage(img, 0, 0, 36, 28);
            img.close();
            const d = g.getImageData(0, 0, 36, 28).data;
            const a = [];
            for (let i = 0; i < d.length; i += 4)
              if (d[i + 3] > 220) a.push((d[i] + 2 * d[i + 1] + d[i + 2]) / 4);
            a.sort((x, y) => x - y);
            if (
              a.length < 100 ||
              a[Math.floor(0.95 * a.length)] - a[Math.floor(0.05 * a.length)] <
                15
            )
              throw Error(
                "Missing tonal structure: " +
                  subject +
                  " / " +
                  match.style +
                  " / " +
                  (blob === painting ? "painting" : "miniature"),
              );
          }
          const encode = async (blob) =>
            new Promise((ok) => {
              const reader = new FileReader();
              reader.onload = () => ok(reader.result.split(",")[1]);
              reader.readAsDataURL(blob);
            });
          return { paint: await encode(painting), mini: await encode(drawing) };
        },
        { subject, match },
      );
      for (const [key, b64] of Object.entries(pair)) {
        const bytes = Buffer.from(b64, "base64");
        assert.ok(bytes.length > 1000);
        writeFileSync(dir + "/" + file + "-" + id + "-" + key + ".png", bytes);
      }
      records.push({
        file,
        subject,
        id,
        name,
        artwork: match.id,
        forced: !!match.forced,
      });
      console.log(file, id);
    }
  }
  writeFileSync(dir + "/index.json", JSON.stringify(records, null, 2));
} finally {
  await browser.close();
}
