import { type Frame, type Poem, canvas, makeBlob } from "./studio";
import { noise } from "./vignette";

// Use only complete phrases found in the source record. An empty label is
// preferable to truncating a verse or inventing an attribution.
const excerpts: Record<string, string> = {
  fog: "The fog",
  eagle: "The Eagle",
  joy: "Eternity",
  cat: "Le Chat",
  pond: "La Carpe",
  butterfly: "papillon",
  frog: "古池や",
  rock: "閑さや",
  plum: "梅が香に",
  road: "茶の花や",
};
export function shortVerse(poem?: Poem) {
  if (!poem) return "";
  const line =
    poem.lang === "zh"
      ? poem.verse.split(/[，。？！\n]/)[0]
      : excerpts[poem.id];
  return line &&
    [...line].length <= 10 &&
    (poem.verse.includes(line) || line === poem.title)
    ? line
    : "";
}

export function linesOf(text: string) {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function paper(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const random = noise(521);
  const sheet = ctx.createImageData(w, h);
  const d = sheet.data;
  for (let y = 0; y < h; y++) {
    let fiber = 0;
    for (let x = 0; x < w; x++) {
      fiber = fiber * 0.76 + (random() - 0.5) * 2.9;
      const grain = (random() + random() - 1) * 10 + fiber;
      const i = 4 * (y * w + x);
      d[i] = 249 + grain;
      d[i + 1] = 246 + grain;
      d[i + 2] = 237 + grain;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(sheet, 0, h);
  ctx.lineWidth = (0.48 * w) / 900;
  for (let i = 0; i < 2300; i++) {
    const x = random() * w,
      y = h + random() * h;
    ctx.strokeStyle = i % 3 ? "rgba(119,83,37,.07)" : "rgba(255,255,255,.45)";
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(
      x + ((random() - 0.5) * w) / 100,
      y + ((random() - 0.5) * h) / 145,
    );
    ctx.stroke();
  }
}

async function typeset(
  g: CanvasRenderingContext2D,
  lines: string[],
  bottom: number,
) {
  if (!lines.length) return;
  const family =
    '"Cormorant Garamond Variable","Noto Serif SC Variable","Noto Serif JP Variable",serif';
  const type = lines.map((line, i) => {
    const latin = /^[\u0000-\u024F\u2000-\u206F]+$/.test(line);
    const size = (latin ? 29 : 22) * (i ? 0.82 : 1);
    return { size, tracking: latin ? 2 : 4 };
  });
  await Promise.all(
    lines.map((line, i) =>
      document.fonts.load("500 " + type[i].size + "px " + family, line),
    ),
  );
  g.textBaseline = "middle";
  g.textAlign = "center";
  const y = Math.min(1120, Math.max(bottom + 45, 1072));
  lines.forEach((line, i) => {
    const { size, tracking } = type[i];
    g.font = "500 " + size + "px " + family;
    g.letterSpacing = tracking + "px";
    g.fillStyle = i ? "#807667" : "#5a5449";
    g.fillText(line, 450 + tracking / 2, y + i * 36, 660);
  });
}

export async function poster(
  photo: Blob,
  illustration: Blob,
  frame: Frame,
  lines: string[],
  side: number,
) {
  if (lines.length > 2 || lines.some((s) => Array.from(s).length > 32))
    throw Error("题字请写在两行内，每行最多 32 个字符。");
  const c = canvas(side * 0.75, side),
    w = c.width,
    h = side / 2;
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  const original = await createImageBitmap(photo);
  try {
    // The two print regions meet on an integer pixel boundary at every size.
    g.save();
    g.beginPath();
    g.rect(0, 0, w, h);
    g.clip();
    g.fillStyle = "#ede9df";
    g.fillRect(0, 0, w, h);
    const fill = frame.fit === "cover";
    const k = (fill ? Math.max : Math.min)(
      w / original.width,
      h / original.height,
    );
    const iw = original.width * k,
      ih = original.height * k;
    g.filter = "contrast(101%) saturate(97%) brightness(101%)";
    g.drawImage(
      original,
      (w - iw) * (fill ? frame.x : 0.5),
      (h - ih) * (fill ? frame.y : 0.5),
      iw,
      ih,
    );
    g.restore();
  } finally {
    original.close();
  }

  g.save();
  g.beginPath();
  g.rect(0, h, w, h);
  g.clip();
  paper(g, w, h);
  g.scale(side / 1200, side / 1200);
  const drawing = await createImageBitmap(illustration);
  let bottom: number;
  try {
    const scale =
      Math.min(444 / drawing.width, 302 / drawing.height) * frame.size;
    const width = drawing.width * scale,
      height = drawing.height * scale;
    const center = 900;
    bottom = center + height / 2;
    g.drawImage(drawing, 450 - width / 2, center - height / 2, width, height);
  } finally {
    drawing.close();
  }
  await typeset(g, lines, bottom);
  g.restore();
  return makeBlob(c);
}
