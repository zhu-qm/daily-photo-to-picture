import { type Frame, type Poem, canvas, makeBlob } from "./studio";

function noise(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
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
