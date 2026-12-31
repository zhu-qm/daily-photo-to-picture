// Run against a local studio. Exercise the actual browser drawing functions,
// never send test photographs to an image or vision provider.
import { chromium } from "playwright-core";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import ts from "typescript";
const testFeedback = process.argv.includes("--feedback");
const dir =
  process.env.AUDIT_DIR ||
  (testFeedback ? ".cache/feedback-audit" : ".cache/audit");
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
  // Disconnected subjects in a clear sky, deliberately outside the centre
  // strip. Check the final trimmed PNG, including opacity at the perimeter.
  const coverage = await page.evaluate(async () => {
    const { illustrate } = window.modules["./vignette"];
    const results = [];
    for (const [x, y, r, weak, edge] of [
      [130, 144, 40],
      [590, 144, 40],
      [55, 44, 19],
      [662, 43, 13],
      [132, 95, 35, true],
      [214, 44, 44, false, true],
      [44, 89, 44, false, true],
      [676, 89, 44, false, true],
    ]) {
      const canvas = document.createElement("canvas");
      canvas.width = 720;
      canvas.height = 480;
      const g = canvas.getContext("2d");
      g.fillStyle = "#83beff";
      g.fillRect(0, 0, 720, 480);
      g.fillStyle = "#456235";
      g.fillRect(0, 300, 720, 180);
      g.fillStyle = "#cc3a14";
      g.beginPath();
      if (edge) g.rect(x - r, y - r, 2 * r, 2 * r);
      else g.arc(x, y, r, 0, 2 * Math.PI);
      g.fill();
      const input = await new Promise((ok) => canvas.toBlob(ok));
      // In this extra scene the painting has a red mark to measure, but
      // its registered photo has almost no contrast against the sky.
      let outline = input;
      if (weak) {
        g.fillStyle = "#83beff";
        g.fillRect(0, 0, 720, 300);
        g.fillStyle = "#74aff0";
        g.fill();
        outline = await new Promise((ok) => canvas.toBlob(ok));
      }
      for (const [focus, region] of [
        [[0.5, 0.5]],
        [[x / 720, y / 480]],
        [
          [0.5, 0.5],
          weak
            ? [0.04, 0.02, 0.33, 0.38]
            : [(x - r) / 720, (y - r) / 480, (x + r) / 720, (y + r) / 480],
        ],
      ]) {
        if (edge && !region) continue;
        const result = await illustrate(
          input,
          "watercolor",
          ["自然风光"],
          focus,
          outline,
          region,
        );
        const im = await createImageBitmap(result);
        const out = document.createElement("canvas");
        out.width = im.width;
        out.height = im.height;
        const output = out.getContext("2d");
        output.drawImage(im, 0, 0);
        im.close();
        const d = output.getImageData(0, 0, out.width, out.height).data;
        let red = 0,
          sky = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 220) continue;
          if (d[i] > d[i + 1] + 70 && d[i] > d[i + 2] + 70) red++;
          if (d[i + 2] > d[i] + 75) sky++;
        }
        results.push({
          x,
          y,
          focus,
          region,
          weak,
          visible: red / ((edge ? 4 : Math.PI) * r * r),
          opaqueSky: sky / (720 * 300),
        });
      }
    }
    return results;
  });
  for (const sample of coverage) {
    if (!sample.weak || sample.region)
      assert.ok(sample.visible > 0.7, JSON.stringify(sample));
    assert.ok(sample.opaqueSky < 0.05, JSON.stringify(sample));
  }
  const weak = coverage.filter((s) => s.weak);
  assert.ok(weak[2].visible > weak[1].visible + 0.3, JSON.stringify(weak));
  console.log(
    "Off-centre motifs retained",
    coverage.map((x) => Math.round(x.visible * 100) + "%").join(" "),
  );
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
  const testControls = process.argv.includes("--controls") || testFeedback;
  const records = [];
  for (const [file, subject] of scenes) {
    if (testControls && file !== "lake") continue;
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
        const { features, tags, focus } = await (
          await api("analyze", body)
        ).json();
        window.sampleFocus = focus;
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
      if (testControls) {
        const checks = await page.evaluate(
          async ({ subject, match, testFeedback }) => {
            const { study } = window.modules["./pigment"];
            const { scale, makeBlob } = window.modules["./studio"];
            const base = await makeBlob(await scale(window.photo, 720));
            const images = [];
            const pixels = [];
            // Hold one axis fixed for each comparison. Compare decoded RGB,
            // not file size or the value of a slider in the DOM.
            const { feedbackKeys } = window.modules["./studio"];
            const cases = testFeedback
              ? [
                  [60, 75],
                  ...feedbackKeys.map((key) => [60, 75, undefined, [key]]),
                ]
              : [
                  [0, 75],
                  [100, 75],
                  [60, 0],
                  [60, 100],
                  [60, 75],
                  [60, 75, [0.52, 0.64, 0.97, 0.99]],
                ];
            for (const [expression, fidelity, region, feedback] of cases) {
              const out = await study(
                base,
                match,
                undefined,
                [subject],
                {
                  expression,
                  fidelity,
                  feedback,
                },
                window.sampleFocus,
                region,
              );
              const c = await scale(out, 720);
              images.push(c.toDataURL("image/jpeg", 0.95).split(",")[1]);
              const g = c.getContext("2d");
              pixels.push(g.getImageData(0, 0, c.width, c.height).data);
            }
            function difference(a, b) {
              let sum = 0;
              for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
              return sum / (a.length * 0.75);
            }
            const changes = testFeedback
              ? Object.fromEntries(
                  feedbackKeys.map((key, i) => [
                    key,
                    difference(pixels[0], pixels[i + 1]),
                  ]),
                )
              : {
                  expression: difference(pixels[0], pixels[1]),
                  fidelity: difference(pixels[2], pixels[3]),
                  region: difference(pixels[4], pixels[5]),
                };
            return { images, changes };
          },
          { subject, match, testFeedback },
        );
        for (const [axis, difference] of Object.entries(checks.changes))
          assert.ok(
            difference > (testFeedback ? 0.05 : 0.5),
            id + " ignored " + axis,
          );
        checks.images.forEach((src, idx) =>
          writeFileSync(
            dir + "/" + id + "-" + idx + ".jpg",
            Buffer.from(src, "base64"),
          ),
        );
        records.push({ id, name, ...checks.changes });
        console.log(
          id,
          ...Object.values(checks.changes).map((v) => v.toFixed(2)),
        );
        continue;
      }
      const pair = await page.evaluate(
        async ({ subject, match }) => {
          const { study } = window.modules["./pigment"];
          const { illustrate } = window.modules["./vignette"];
          const painting = await study(
            window.photo,
            match,
            undefined,
            [subject],
            undefined,
            window.sampleFocus,
          );
          const drawing = await illustrate(
            painting,
            match.style,
            [subject],
            window.sampleFocus,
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
  writeFileSync(
    dir +
      (testFeedback
        ? "/feedback.json"
        : testControls
          ? "/controls.json"
          : "/index.json"),
    JSON.stringify(records, null, 2),
  );
} finally {
  await browser.close();
}
