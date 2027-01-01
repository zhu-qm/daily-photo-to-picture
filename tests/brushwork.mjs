// Compare two hands with the same photograph, medium, seed, palette and
// controls. A fixed DeepSeek-style guide exercises the second local path.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { loadRenderer, startBrowser } from "./renderer.mjs";
const dir = process.env.AUDIT_DIR || ".cache/brushwork";
const base = process.env.STUDIO_URL || "http://127.0.0.1:8766";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const browser = await startBrowser();
try {
  mkdirSync(dir, { recursive: true });
  const page = await loadRenderer(browser, base);
  await page.evaluate(async () => {
    const { clean, scale, makeBlob } = window.modules["./studio"];
    window.works = (await (await fetch("/api/catalog")).json()).works;
    const lake = await clean(await (await fetch("/samples/lake.jpg")).blob());
    window.photo = await makeBlob(await scale(lake, 1120));
    window.small = await makeBlob(await scale(lake, 520));
  });
  const pairs = [
    ["impression", 136510, 437310],
    ["post", 436535, 135185],
    ["impasto", 436535, 125234],
    ["watercolor", 12150, 132366],
    ["ink", 131335, 130940],
    ["pen", 336318, 107251],
    ["ukiyo", 103244, 45434],
    ["baroque", 437394, 437881],
    ["renaissance", 144966, 436986],
    ["abstract", 143278, 137078],
    ["modern", 126212, 172784],
  ];
  const results = [];
  for (const [style, a, b] of pairs) {
    const values = await page.evaluate(
      async ({ style, a, b }) => {
        const { study } = window.modules["./pigment"];
        const { illustrate } = window.modules["./vignette"];
        const { scale } = window.modules["./studio"];
        const works = [a, b].map((id) => window.works.find((w) => w.id === id));
        const match = { id: a, style, palette: works[0].palette };
        const guide = {
          palette: [
            [34, 41, 51],
            [97, 122, 141],
            [242, 229, 193],
          ],
          strength: 0.28,
          direction: "contour",
          stroke: 1.1,
        };
        const render = (w, g) =>
          study(
            window.small,
            match,
            g,
            ["湖光山色"],
            undefined,
            [0.59, 0.64],
            undefined,
            w.brushwork,
          );
        const rgb = async (image) => {
          const c = await scale(image, 520);
          return c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        };
        const diff = async (first, second) => {
          const left = await rgb(first),
            right = await rgb(second);
          let sum = 0;
          for (let i = 0; i < left.length; i += 4)
            for (let k = 0; k < 3; k++)
              sum += Math.abs(left[i + k] - right[i + k]);
          return Number((sum / (left.length * 0.75)).toFixed(3));
        };
        const first = await render(works[0]);
        const small = await illustrate(
          first,
          style,
          ["湖光山色"],
          [0.59, 0.64],
          window.small,
          undefined,
          works[0].brushwork,
        );
        const im = await createImageBitmap(small);
        const ok = im.width > 40 && im.height > 40;
        im.close();
        return {
          style,
          a,
          b,
          repeat: await diff(first, await render(works[0])),
          local: await diff(first, await render(works[1])),
          guided: await diff(
            await render(works[0], guide),
            await render(works[1], guide),
          ),
          ok,
        };
      },
      { style, a, b },
    );
    console.log(style, values.repeat, values.local, values.guided);
    results.push(values);
    assert.ok(values.ok);
    assert.equal(values.repeat, 0);
    if (!process.env.AUDIT_SRC)
      assert.ok(values.local > 1 && values.guided > 1, style);
  }
  writeFileSync(dir + "/differences.json", JSON.stringify(results, null, 2));
  // A plain painted field removes the subject's own horizontal and vertical
  // edges. Transverse gradients should be stronger across horizontal dabs.
  const field = await page.evaluate(async () => {
    const { study } = window.modules["./pigment"];
    const { canvas, makeBlob, scale } = window.modules["./studio"];
    const c = canvas(640, 420),
      g = c.getContext("2d");
    g.fillStyle = "#868686";
    g.fillRect(0, 0, c.width, c.height);
    const source = await makeBlob(c);
    const samples = {};
    for (const number of [136510, 437310, 436535, 135185]) {
      const { brushwork, style } = window.works.find((w) => w.id === number);
      const painting = await study(
        source,
        {
          id: 1000,
          style,
          palette: [
            [48, 48, 48],
            [222, 222, 222],
          ],
        },
        undefined,
        [],
        undefined,
        undefined,
        undefined,
        brushwork,
      );
      const result = await scale(painting, 640);
      const pixels = result.getContext("2d").getImageData(0, 0, 640, 420).data;
      let dx = 0,
        dy = 0;
      for (let y = 24; y < 396; y++)
        for (let x = 24; x < 616; x++) {
          const i = (y * 640 + x) * 4 + 1;
          dx += Math.abs(pixels[i + 4] - pixels[i - 4]);
          dy += Math.abs(pixels[i + 2560] - pixels[i - 2560]);
        }
      samples[number] = Number((dy / dx).toFixed(3));
    }
    return samples;
  });
  console.log("Vertical / horizontal changes on plain paper", field);
  if (!process.env.AUDIT_SRC) assert.ok(field[136510] > field[437310] * 1.15);
  // The contact sheet uses actual reference palettes and IDs.
  const sheet = await page.evaluate(async () => {
    const { study } = window.modules["./pigment"];
    const { canvas } = window.modules["./studio"];
    const sheet = canvas(1320, 1510);
    const ctx = sheet.getContext("2d");
    ctx.fillStyle = "#f8f4eb";
    ctx.fillRect(0, 0, 1320, 1510);
    ctx.fillStyle = "#312d26";
    ctx.font = '600 32px "Microsoft YaHei"';
    ctx.fillText("一处湖景，六种用笔", 36, 52);
    ctx.fillStyle = "#766551";
    ctx.font = '19px "Microsoft YaHei"';
    ctx.fillText(
      "本地画笔     /     转绘强度 60     /     主体保真度 75",
      750,
      51,
    );
    for (const [index, id] of [
      136510, 437310, 436535, 135185, 12150, 132366,
    ].entries()) {
      const w = window.works.find((work) => work.id === id);
      const painting = await study(
        window.photo,
        w,
        undefined,
        ["湖光山色"],
        undefined,
        [0.59, 0.64],
        undefined,
        w.brushwork,
      );
      const im = await createImageBitmap(painting);
      const x = 36 + (index % 2) * 636,
        y = 82 + Math.floor(index / 2) * 473;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(im, x, y, 612, 408);
      im.close();
      ctx.font = 'bold 20px "Microsoft YaHei"';
      ctx.fillStyle = "#382f25";
      ctx.fillText(w.author + "  ·  " + w.brushwork.label, x, y + 438);
      ctx.font = '17px "Microsoft YaHei"';
      ctx.textAlign = "right";
      ctx.fillStyle = "#766551";
      ctx.fillText("《" + w.title + "》", x + 612, y + 438);
      ctx.textAlign = "left";
    }
    return sheet.toDataURL("image/jpeg", 0.94).split(",")[1];
  });
  writeFileSync(dir + "/lake.jpg", Buffer.from(sheet, "base64"));
} finally {
  await browser.close();
}
