import { contours } from "./drawing";
import { canvas, makeBlob } from "./studio";

export function noise(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
const clip = (n: number) => Math.min(1, Math.max(0, n));
type RGB = [number, number, number];
const distance = (a: RGB, b: RGB) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const light = (c: RGB) => c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1;

// Reduce the actual painting to a handful of pigments. Seed with the most
// distant colours so small accents (a scarf, a boat, a flower) are retained.
function pigments(samples: RGB[], count: number) {
  const colors = [samples[samples.length >> 1]];
  const groups = new Uint8Array(samples.length);
  const error = new Float32Array(samples.length).fill(Infinity);
  while (colors.length < count) {
    let best = 0;
    const last = colors[colors.length - 1];
    for (let i = 0; i < samples.length; i++) {
      error[i] = Math.min(error[i], distance(samples[i], last));
      if (error[i] > error[best]) best = i;
    }
    if (error[best] < 100) break;
    colors.push(samples[best]);
  }
  for (let pass = 0; pass < 6; pass++) {
    const sums = colors.map(() => [0, 0, 0, 0]);
    samples.forEach((c, i) => {
      let d = Infinity;
      for (let j = 0; j < colors.length; j++) {
        const v = distance(c, colors[j]);
        if (v < d) {
          groups[i] = j;
          d = v;
        }
      }
      const total = sums[groups[i]];
      total[0] += c[0];
      total[1] += c[1];
      total[2] += c[2];
      total[3]++;
    });
    sums.forEach(([r, g, b, n], i) => {
      if (n) colors[i] = [r / n, g / n, b / n];
    });
  }
  return { colors, groups };
}

// Trace inwards from the paper edges. A strong colour discontinuity blocks
// propagation. Along the base keep objects touching the ground in the scene.
function background(
  rgb: RGB[],
  w: number,
  h: number,
  landscape: boolean,
  face: boolean,
) {
  const cost = new Float32Array(w * h).fill(Infinity);
  const smooth = rgb.map((c, p): RGB => {
    if (p < w || p >= w * (h - 1) || p % w === 0 || p % w === w - 1) return c;
    return [0, 1, 2].map(
      (k) =>
        (c[k] * 2 +
          rgb[p - 1][k] +
          rgb[p + 1][k] +
          rgb[p + w][k] +
          rgb[p - w][k]) /
        6,
    ) as RGB;
  });
  const steps = (p: number, q: number) =>
    cost[q] +
    Math.max(0, Math.sqrt(distance(smooth[p], smooth[q])) - 4) * 0.82 +
    0.19;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (
        y === 0 ||
        ((x === 0 || x === w - 1) &&
          y < h * (landscape ? 0.22 : face ? 0.64 : 1))
      )
        cost[y * w + x] = 0;
    }
  for (let i = 0; i < 3; i++) {
    for (let p = 0; p < cost.length; p++) {
      if (p % w) cost[p] = Math.min(cost[p], steps(p, p - 1));
      if (p >= w) cost[p] = Math.min(cost[p], steps(p, p - w));
    }
    for (let p = cost.length - 1; p >= 0; p--) {
      if (p % w < w - 1) cost[p] = Math.min(cost[p], steps(p, p + 1));
      if (p < cost.length - w) cost[p] = Math.min(cost[p], steps(p, p + w));
    }
  }
  return cost;
}

export async function illustrate(
  painting: Blob,
  style: string,
  tags: string[],
  focus: [number, number],
) {
  const subject = tags.join(" ");
  const im = await createImageBitmap(painting);
  const face =
    /人物|人像|宠物|狗|猫|合照/.test(subject) ||
    (im.height > im.width * 1.1 && !/建筑|花卉|山|海/.test(subject));
  const vista =
    !face && /风光|湖|山|海|街景|城市|天际线|建筑|高楼|河/.test(subject);
  const water = vista && /湖|海|江|河|水面/.test(subject);
  const angular = /bauhaus|abstract|retro/.test(style);
  const wash = /ink|watercolor/.test(style);
  const pen = style === "pen";
  const resolution = face ? 275 : pen || vista ? 210 : 171;
  const f = resolution / Math.max(im.width, im.height);
  const field = canvas(Math.max(6, im.width * f), Math.max(6, im.height * f));
  const { width: w, height: h } = field,
    n = w * h;
  const g = field.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  try {
    g.drawImage(im, 0, 0, w, h);
  } finally {
    im.close();
  }
  const d = g.getImageData(0, 0, w, h).data;
  const rgb: RGB[] = Array.from({ length: n }, (_, i) => [
    d[i * 4],
    d[i * 4 + 1],
    d[i * 4 + 2],
  ]);
  const { colors, groups } = pigments(
    rgb,
    pen ? 5 : angular ? 7 : face ? 15 : 10,
  );
  const cost = background(rgb, w, h, vista, face);
  const rand = noise(172);
  // Simplify isolated flecks without rounding away narrow gestures and profiles.
  for (let pass = 0; pass < (pen || face ? 0 : 2); pass++) {
    const src = groups.slice();
    const counts = new Uint8Array(colors.length);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        counts.fill(0);
        let best = src[i];
        for (const j of [-w, 0, w])
          for (const k of [-1, 0, 1]) {
            const color = src[i + j + k];
            counts[color]++;
            if (counts[color] > counts[best]) best = color;
          }
        if (counts[best] >= 4 || counts[src[i]] === 1) groups[i] = best;
      }
  }

  const kept = new Uint8Array(n);
  const cx = 0.5 + 0.56 * (clip(focus[0]) - 0.5),
    cy = 0.5 + 0.48 * (clip(focus[1]) - 0.5);
  let area = 0;
  for (let p = 0; p < n; p++) {
    const x = ((p % w) + 0.5) / w,
      y = (Math.floor(p / w) + 0.5) / h;
    // Break the outer silhouette into uneven, shorter strokes near the margins.
    const edge =
      (Math.sin(37 * x + 4 * y) +
        Math.sin(29 * y - 7 * x) +
        Math.sin(71 * x + 51 * y)) *
        0.011 +
      (rand() - 0.5) * 0.023;
    const u = Math.abs(x - cx) * 2,
      v = Math.abs(y - cy) * 2;
    const rim = Math.pow(u, 2.8) + Math.pow(v, 2.6);
    if (
      rim > 0.94 + edge * 4.5 ||
      x < 0.015 ||
      x > 0.985 ||
      y < 0.016 ||
      y > 0.984
    )
      continue;
    const value = light(rgb[p]);
    const threshold = vista
      ? (wash ? 44 : 70) - clip(y * 2 - 0.4) * (wash ? 31 : 57)
      : 58 - clip(1 - rim) * 26;
    if (cost[p] < threshold && !(vista && y > 0.58 + edge * 2)) continue;
    if ((pen && value > 232) || (wash && value > 238) || (value > 246 && !face))
      continue;
    kept[p] = 1;
    area++;
  }
  // A backlit scene or an almost monochrome drawing may not have a closed contour.
  if (area < n * (pen ? 0.025 : 0.085)) {
    for (let i = 0; i < n; i++) {
      const x = ((i % w) + 0.5) / w,
        y = (Math.floor(i / w) + 0.5) / h;
      kept[i] = +(
        ((x - cx) * 2.1) ** 2 + ((y - cy) * 2.1) ** 2 < 0.92 + rand() * 0.08 &&
        (!pen || light(rgb[i]) < 235)
      );
    }
  }

  // Omit detached pinpricks outside a motif. Keep nearby small features
  // such as eyes, stems, or the gap between two figures.
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!kept[i] || seen[i]) continue;
    const group = [i];
    seen[i] = 1;
    for (let j = 0; j < group.length; j++) {
      const p = group[j];
      for (const q of [p - w, p - 1, p + 1, p + w]) {
        if (kept[q] && !seen[q]) {
          group.push(q);
          seen[q] = 1;
        }
      }
    }
    if (
      group.length <
      n * (pen ? 0.00025 : vista && i < n * 0.22 ? 0.014 : 0.0018)
    )
      for (const p of group) kept[p] = 0;
  }

  // Bridge small gaps entirely enclosed by the silhouette; preserve open sky.
  if (!pen)
    for (let x = 1; x < w - 1; x++) {
      let start = -1;
      for (let y = 1; y < h - 1; y++) {
        const p = y * w + x;
        if (!kept[p]) continue;
        if (start >= 0 && y - start < h * (vista ? 0.06 : 0.08))
          for (let j = start + 1; j < y; j++) kept[j * w + x] = 1;
        start = y;
      }
    }
  // Draw closed colour shapes on transparent paper. A common displacement
  // field keeps adjoining edges registered, with a little wobble in each pass.
  const s = 1220 / resolution;
  const plate = canvas((w + 6) * s, (h + 6) * s);
  const ctx = plate.getContext("2d", { willReadFrequently: true })!;
  ctx.scale(s, s);
  ctx.translate(2, 2);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const cols = w + 2,
    rows = h + 2;
  const lum = new Float32Array(cols * rows);
  const order = colors
    .map((_, i) => i)
    .sort((a, b) => light(colors[b]) - light(colors[a]));
  for (const k of order) {
    lum.fill(0);
    for (let i = 0; i < n; i++)
      if (kept[i] && groups[i] === k)
        lum[i + cols + 1 + 2 * Math.floor(i / w)] = 1;
    const pigment = colors[k];
    const tone = light(pigment);
    const ink = pigment.map((v, j) =>
      Math.round(
        pen
          ? Math.max(26, v * 1.8 - 201) + [7, 4, 0][j]
          : v * 0.94 + (v - tone) * 0.12 + [12, 9, 6][j],
      ),
    );
    const shapes = new Path2D();
    const accent = new Path2D();
    contours({ lum, cols, rows, dx: 1, dy: 1 }, 0.5, (points) => {
      const len = points.length;
      if (len < (pen || face ? 4 : 9)) return;
      const stride = angular ? 2 : face && len < 45 ? 1 : len > 50 ? 3 : 2;
      const line: number[][] = [];
      for (let i = 0; i < len; i += stride) {
        const [x, y] = points[i];
        line.push([
          x + 0.2 * Math.sin(0.62 * y + x * 0.27) + 0.18 * (rand() - 0.5),
          y + 0.24 * Math.sin(x * 0.67 - y * 0.25) + 0.17 * (rand() - 0.5),
        ]);
      }
      const path = new Path2D();
      const [a, b] = line[line.length - 1];
      path.moveTo((a + line[0][0]) / 2, (b + line[0][1]) / 2);
      for (let i = 0; i < line.length; i++) {
        const [x, y] = line[i],
          [xx, yy] = line[(i + 1) % line.length];
        if (angular) path.lineTo(x, y);
        else path.quadraticCurveTo(x, y, (x + xx) * 0.5, (y + yy) * 0.5);
        if (len > 24 && rand() < 0.13) {
          accent.moveTo(x + 0.55, y - 0.17);
          accent.quadraticCurveTo(
            (x + xx) * 0.5,
            (y + yy) * 0.5 - 0.42,
            xx + 0.36,
            yy + 0.16,
          );
        }
      }
      path.closePath();
      shapes.addPath(path);
    });
    ctx.fillStyle = ctx.strokeStyle = "rgb(" + ink.join(",") + ")";
    ctx.globalAlpha = wash ? 0.82 : 0.98;
    ctx.fill(shapes, "evenodd");
    ctx.globalAlpha = wash ? 0.35 : 0.91;
    ctx.lineWidth = wash ? 0.91 : 0.71;
    ctx.stroke(shapes);
    ctx.lineWidth = wash ? 2.25 : 1.18;
    ctx.globalAlpha = wash ? 0.11 : 0.07;
    ctx.stroke(shapes);
    ctx.globalAlpha = 0.56;
    ctx.lineWidth = 0.31;
    ctx.stroke(accent);
  }
  // Condense brush direction and texture into a few broken accents.
  if (!angular && !pen) {
    for (let i = 0; i < n; i++) {
      if (!kept[i] || rand() > 0.16) continue;
      const x = i % w,
        y = Math.floor(i / w);
      if (x < 1 || x >= w - 1 || y < 1 || y >= h - 1) continue;
      const dx = light(rgb[i + 1]) - light(rgb[i - 1]);
      const dy = light(rgb[i + w]) - light(rgb[i - w]);
      const length = Math.hypot(dx, dy);
      if (length < 15) continue;
      const brush = 0.65 + rand() * 1.8;
      const u = (dy / length) * brush,
        v = (-dx / length) * brush;
      ctx.strokeStyle = "rgb(" + rgb[i].join(",") + ")";
      ctx.globalAlpha = 0.25 + 0.38 * rand();
      ctx.lineWidth = 0.22 + rand() * (style === "impasto" ? 1.55 : 0.68);
      ctx.beginPath();
      ctx.moveTo(x + 1.5 - u, y + 1.5 - v);
      ctx.quadraticCurveTo(x + 1.8, y + 1.3, x + 1.5 + u, y + 1.5 + v);
      ctx.stroke();
    }
  }
  if (water && !angular && !pen) {
    // The quiet, lower planes become broken, horizontal reflections.
    for (let i = 0; i < 230; i++) {
      const x = Math.floor(rand() * (w - 2)) + 1,
        y = Math.floor((0.71 + rand() * 0.27) * h);
      const p = y * w + x;
      if (
        !kept[p] ||
        light(rgb[p]) < 94 ||
        distance(rgb[p - 1], rgb[p + 1]) > 690
      )
        continue;
      const r = 1 + rand() * 6;
      ctx.beginPath();
      ctx.moveTo(x + 1 - r, y + 1);
      ctx.quadraticCurveTo(x + 1, y + 1.3, x + 1 + r, y + 1 + rand() * 0.27);
      ctx.strokeStyle = rand() < 0.65 ? "#fffaec" : "#373a38";
      ctx.globalAlpha = 0.12 + rand() * 0.45;
      ctx.lineWidth = 0.24 + rand() * 0.72;
      ctx.stroke();
    }
  }
  return trim(plate);
}

// The optional image edit returns an isolated drawing on white. Lift only
// paper connected to the outside, leaving white clothing and other highlights.
export async function clearPaper(input: Blob) {
  const img = await createImageBitmap(input);
  const s = Math.min(1, 1600 / Math.max(img.width, img.height));
  const plate = canvas(img.width * s, img.height * s),
    { width: w, height: h } = plate;
  const g = plate.getContext("2d", { willReadFrequently: true })!;
  try {
    g.drawImage(img, 0, 0, w, h);
  } finally {
    img.close();
  }
  const pixels = g.getImageData(0, 0, w, h),
    d = pixels.data;
  const queue = new Uint32Array(w * h),
    seen = new Uint8Array(w * h);
  let end = 0;
  function visit(p: number) {
    if (seen[p]) return;
    seen[p] = 1;
    const i = p * 4;
    const v = Math.min(d[i], d[i + 1], d[i + 2]);
    if (d[i + 3] > 35 && v < 214) return;
    d[i + 3] = Math.round(d[i + 3] * clip((239 - v) / 25));
    queue[end++] = p;
  }
  for (let x = 0; x < w; x++) {
    visit(x);
    visit(w * (h - 1) + x);
  }
  for (let y = 0; y < h; y++) {
    visit(w * y);
    visit(w * y + w - 1);
  }
  for (let k = 0; k < end; k++) {
    const p = queue[k];
    if (p >= w) visit(p - w);
    if (p < w * (h - 1)) visit(p + w);
    if (p % w) visit(p - 1);
    if (p % w < w - 1) visit(p + 1);
  }
  if (end < w * h * 0.13)
    throw Error("插画周围没有足够留白，已保留原版。本次生成可能已计费。");
  g.putImageData(pixels, 0, 0);
  return trim(plate);
}

// Centre the inked area rather than the original image boundaries.
function trim(plate: HTMLCanvasElement) {
  const { width: w, height: h } = plate;
  const g = plate.getContext("2d")!;
  const pixels = g.getImageData(0, 0, w, h).data;
  let left = w,
    right = 0,
    top = h,
    bottom = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (pixels[(y * w + x) * 4 + 3] < 48) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  if (right <= left || bottom <= top)
    throw Error("没有找到清晰的插画轮廓，请换一种画风重绘。");
  const out = canvas(right - left + 9, bottom - top + 9);
  out.getContext("2d")!.drawImage(plate, 4 - left, 4 - top);
  return makeBlob(out);
}
