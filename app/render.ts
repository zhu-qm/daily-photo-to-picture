import {
  type Frame,
  type Match,
  type PaintGuide,
  type Poem,
  canvas,
  makeBlob,
  scale,
} from "./studio";

const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));
function noise(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const luminance = (c: number[]) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;

// Interpolate the proposed colours once per lightness level, not per pixel.
function toneRamp(guide: PaintGuide) {
  const colors = [...guide.palette].sort((a, b) => luminance(a) - luminance(b));
  return Array.from({ length: 256 }, (_, i) => {
    const position = (i / 255) * (colors.length - 1);
    const lo = Math.min(Math.floor(position), colors.length - 2);
    return colors[lo].map(
      (channel, k) => channel + (position - lo) * (colors[lo + 1][k] - channel),
    );
  });
}

// Local pixels and geometry remain the source, with an optional validated colour and brush plan.
export async function study(photo: Blob, match: Match, guide?: PaintGuide) {
  const c = await scale(photo, 1600),
    w = c.width,
    h = c.height,
    ctx = c.getContext("2d")!;
  const pixels = ctx.getImageData(0, 0, w, h),
    d = pixels.data,
    style = match.style;
  const palette = match.palette
    .slice()
    .sort((a, b) => luminance(a) - luminance(b));
  const rng = noise(1775),
    gray = new Float32Array(w * h);
  const blocks = ["bauhaus", "abstract"].includes(style);
  const ramp = guide && toneRamp(guide);
  const px = (x: number, y: number) =>
    clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1);
  for (let p = 0; p < w * h; p++)
    gray[p] = d[p * 4] * 0.299 + d[p * 4 + 1] * 0.587 + d[p * 4 + 2] * 0.114;
  for (let p = 0; p < w * h; p++) {
    const i = p * 4,
      y = gray[p],
      z = y / 255;
    const shade = palette[Math.floor(z * palette.length * 0.999)] || [0, 0, 0];
    const line = Math.min(
      65,
      (Math.abs(y - gray[p + 1] || 0) + Math.abs(y - gray[p + w] || 0)) * 0.9,
    );
    const grain = (rng() - 0.5) * 9;
    const tint = ramp?.[Math.round(y)];
    for (let a = 0; a < 3; a++) {
      const orig = d[i + a];
      const washed = orig * 0.84 + shade[a] * 0.16;
      let val = washed;
      if (style === "ink")
        val =
          [246, 240, 220][a] -
          (1 - Math.pow(z, 0.7)) * 220 -
          line * 0.95 +
          (orig - y) * 0.15 +
          (shade[a] - y) * 0.12;
      else if (style === "baroque")
        val = (washed * 0.78 + y * 0.22) * (0.42 + 0.83 * z) + [13, 2, -10][a];
      else if (style === "renaissance")
        val = washed * 0.81 + Math.sqrt(z) * [55, 44, 26][a];
      else if (style === "ukiyo")
        val = Math.round((washed * 0.7 + [79, 73, 58][a]) / 32) * 32 - line;
      else if (style === "retro")
        val =
          ([17, 48, 67][a] * (1 - z) + [255, 209, 124][a] * z) * 0.84 +
          orig * 0.16 +
          Math.sin(z * 3.14) * [63, -22, -15][a] -
          line * 0.4;
      else val = (washed - y) * 1.21 + y * 1.05 + 4;
      if (guide && tint) val += (tint[a] - val) * guide.strength;
      d[i + a] = val + grain;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const size = (Math.max(w, h) / 330) * (guide?.stroke ?? 1);
  const color = (p: number) =>
    "rgb(" + d[p * 4] + "," + d[p * 4 + 1] + "," + d[p * 4 + 2] + ")";
  if (blocks) {
    const k = Math.max(4, Math.round(size * (style === "abstract" ? 4 : 6)));
    for (let y = 0; y < h; y += k)
      for (let x = 0; x < w; x += k) {
        const p = px(x, y);
        ctx.globalAlpha = 0.7;
        ctx.fillStyle = color(p);
        ctx.fillRect(x, y, k, k);
        ctx.fillStyle = color(px(x + k - 1, y + k - 1));
        ctx.beginPath();
        ctx.moveTo(x, y + k);
        ctx.lineTo(x + k, y);
        ctx.lineTo(x + k, y + k);
        ctx.fill();
        if (style === "bauhaus" && rng() < 0.14) {
          ctx.fillStyle = color(px(x, y + k));
          ctx.beginPath();
          ctx.arc(x + k / 2, y + k / 2, k / 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
  } else if (guide || ["impression", "post", "modern", "ink"].includes(style)) {
    ctx.lineCap = "round";
    const step = Math.max(1, Math.round(size));
    const expressive = ["impression", "post", "modern"].includes(style);
    const opacity = expressive ? 0.62 : style === "ink" ? 0.28 : 0.22;
    const direction = guide
      ? {
          contour: undefined,
          horizontal: 0,
          vertical: Math.PI / 2,
          diagonal: -Math.PI / 4,
        }[guide.direction]
      : match.id === 125234
        ? 0
        : undefined;
    const length = match.id === 436535 ? 2.8 : match.id === 125234 ? 2.4 : 1.65;
    for (const s of [step * 1.6, step * 0.72]) {
      for (let yy = 0; yy < h; yy += s * 0.8)
        for (let xx = 0; xx < w; xx += s * 0.8) {
          const x = Math.floor(xx + rng() * s),
            y = Math.floor(yy + rng() * s),
            p = px(x, y);
          const a = gray[px(x + step, y)] - gray[px(x - step, y)],
            b = gray[px(x, y + step)] - gray[px(x, y - step)];
          const edge = Math.abs(a) + Math.abs(b) > 95;
          const contour = Math.atan2(a, -b);
          const angle =
            (guide && edge ? contour : (direction ?? contour)) +
            (rng() - 0.5) * 0.9;
          const len = s * length * (0.5 + rng() * 0.65);
          const dx = Math.cos(angle) * len,
            dy = Math.sin(angle) * len;
          ctx.strokeStyle = color(p);
          ctx.lineWidth = Math.max(0.8, s * (0.35 + rng() * 0.46));
          ctx.globalAlpha = opacity * (edge ? 0.48 : 1);
          ctx.beginPath();
          ctx.moveTo(x - dx, y - dy);
          ctx.quadraticCurveTo(x - dy * 0.35, y + dx * 0.35, x + dx, y + dy);
          ctx.stroke();
        }
    }
  }
  return makeBlob(c);
}

export async function poster(
  photo: Blob,
  poem: Poem | undefined,
  frame: Frame,
  side: number,
) {
  const img = await createImageBitmap(photo);
  try {
    const c = canvas(side * 0.75, side),
      g = c.getContext("2d")!;
    g.scale(side / 1200, side / 1200);
    const vertical = poem && ["zh", "ja"].includes(poem.lang);
    const family =
      poem?.lang === "ja"
        ? "Noto Serif JP Variable"
        : vertical
          ? "Noto Serif SC Variable"
          : "Cormorant Garamond Variable";
    const lines = poem?.verse.split("\n") || [];
    const by = poem
      ? poem.author +
        (poem.lang === "ja"
          ? ""
          : vertical
            ? "  ·  " + poem.title
            : "   /   " + poem.title)
      : "";
    await Promise.all([
      document.fonts.load('600 45px "' + family + '"', lines.join("") + by),
      document.fonts.load('500 21px "' + family + '"', by),
    ]);
    const circle = frame.layout === "circle",
      arch = frame.layout === "arch";
    const paper =
      poem?.lang === "ja"
        ? "#edeae1"
        : poem?.lang === "fr"
          ? "#f6eee4"
          : poem?.lang === "en"
            ? "#eff0e9"
            : "#f6f1e5";
    g.fillStyle = paper;
    g.fillRect(0, 0, 900, 1200);
    const rand = noise(521);
    g.fillStyle = "#6d5325";
    g.globalAlpha = 0.075;
    for (let i = 0; i < 31000; i++)
      g.fillRect(rand() * 900, rand() * 1200, rand() * 1.5, 0.75);
    g.globalAlpha = 1;
    const w = circle ? 700 : arch ? 710 : 816,
      h = circle ? 700 : poem ? 765 : 1090,
      x = (900 - w) / 2,
      y = poem ? 70 : (1200 - h) / 2;
    g.save();
    g.beginPath();
    if (circle) g.arc(450, y + h / 2, w / 2, 0, Math.PI * 2);
    else if (arch) {
      g.moveTo(x, y + h);
      g.lineTo(x, y + w / 2);
      g.arc(450, y + w / 2, w / 2, Math.PI, Math.PI * 2);
      g.lineTo(x + w, y + h);
      g.closePath();
    } else g.rect(x, y, w, h);
    g.clip();
    const k = Math.max(w / img.width, h / img.height) * frame.zoom;
    const iw = img.width * k,
      ih = img.height * k;
    g.filter = vertical ? "saturate(82%) contrast(97%)" : "saturate(96%)";
    g.drawImage(img, x + (w - iw) * frame.x, y + (h - ih) * frame.y, iw, ih);
    g.restore();
    if (poem) {
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = poem.lang === "fr" ? "#5a362a" : "#253a36";
      const center = (1200 + y + h) / 2 - 10;
      if (vertical && circle) {
        const step = Math.min(
          36,
          285 / Math.max(...lines.map((l) => [...l].length)),
        );
        const start = 450 + lines.length * 34;
        lines.forEach((line, i) => {
          g.font = "600 " + step * 0.91 + 'px "' + family + '"';
          Array.from(line).forEach((char, j) => {
            const p = "。，、".includes(char);
            g.fillText(
              char,
              start - i * 65 + (p ? step * 0.55 : 0),
              center -
                (line.length - 1) * step * 0.5 +
                step * j -
                (p ? step * 0.55 : 0),
            );
          });
        });
        const ax = start - lines.length * 65 - 8;
        g.font = '500 20px "' + family + '"';
        const chars = Array.from(by.replace(/ /g, ""));
        chars.forEach((ch, j) =>
          g.fillText(ch, ax, center - (chars.length - 1) * 12 + j * 24),
        );
        g.strokeStyle = "#a64a33";
        g.lineWidth = 2;
        g.strokeRect(ax - 10, center + (chars.length - 1) * 12 + 23, 20, 22);
        g.fillStyle = "#a64a33";
        g.font = '500 14px "Noto Serif SC Variable"';
        g.fillText("诗", ax, center + (chars.length - 1) * 12 + 34);
      } else {
        const size = vertical ? 42 : 48;
        g.font = "600 " + size + 'px "' + family + '"';
        lines.forEach((line, i) =>
          g.fillText(
            line,
            450,
            center - 42 + (i - (lines.length - 1) / 2) * 68,
            775,
          ),
        );
        g.fillRect(426, center + 58, 48, 1.3);
        g.font = "500 " + (vertical ? 23 : 26) + 'px "' + family + '"';
        g.fillText(by, 450, center + 106, 760);
      }
    }
    return makeBlob(c);
  } finally {
    img.close();
  }
}
