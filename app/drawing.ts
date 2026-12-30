import { canvas, type PaintGuide } from "./studio";
const clamp = (x: number, high = 1) => Math.max(0, Math.min(high, x));

// A stroke samples a patch of the subject. The output starts on fresh ground
// and is never composited with the source photograph.
export function patches(source: HTMLCanvasElement, diameter: number) {
  const sheet = canvas(
    Math.max(1, source.width / diameter),
    Math.max(1, source.height / diameter),
  );
  const ctx = sheet.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  const { width: w, height: h } = sheet;
  ctx.drawImage(source, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const lum = new Float32Array(w * h);
  for (let p = 0; p < lum.length; p++)
    lum[p] =
      data[p * 4] * 0.299 + data[p * 4 + 1] * 0.587 + data[p * 4 + 2] * 0.114;
  const at = (x: number, y: number) =>
    clamp(Math.floor((y * h) / source.height), h - 1) * w +
    clamp(Math.floor((x * w) / source.width), w - 1);
  return {
    data,
    lum,
    at,
    cols: w,
    rows: h,
    dx: source.width / w,
    dy: source.height / h,
  };
}

type Drawing = {
  ctx: CanvasRenderingContext2D;
  source: HTMLCanvasElement;
  size: number;
  random: () => number;
  ramp: number[][];
  guide?: PaintGuide;
  style: string;
  face: boolean;
  architecture: boolean;
};

// Follow the boundaries of broad value masses. Link adjacent intersections
// into paths before inking, so a contour can change weight or break off.
export function contours(
  field: Pick<
    ReturnType<typeof patches>,
    "lum" | "cols" | "rows" | "dx" | "dy"
  >,
  level: number,
  paint: (line: number[][]) => void,
) {
  const { lum, cols, rows, dx, dy } = field;
  const links = new Map<number, number[]>();
  const points = new Map<number, number[]>();
  function join(a: number, b: number) {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      if (!links.has(from)) links.set(from, []);
      links.get(from)!.push(to);
    }
  }
  for (let y = 0; y < rows - 1; y++)
    for (let x = 0; x < cols - 1; x++) {
      const p = y * cols + x;
      const side: number[] = [];
      function cross(i: number, vertical: number) {
        const v = lum[i],
          t = lum[i + (vertical ? cols : 1)];
        if (v < level === t < level) return;
        const key = i * 2 + vertical;
        side.push(key);
        if (points.has(key)) return;
        const f = (level - v) / (t - v);
        points.set(key, [
          ((i % cols) + 0.5 + (vertical ? 0 : f)) * dx,
          (Math.floor(i / cols) + 0.5 + (vertical ? f : 0)) * dy,
        ]);
      }
      cross(p, 0);
      cross(p + 1, 1);
      cross(p + cols, 0);
      cross(p, 1);
      if (side.length >= 2) join(side[0], side[1]);
      if (side.length === 4) join(side[2], side[3]);
    }
  for (const degree of [1, 2])
    for (const [start, neighbors] of links) {
      if (neighbors.length !== degree) continue;
      let index = start;
      const line = [points.get(start)!];
      while (links.has(index)) {
        const next = links.get(index)!.find((i) => links.has(i));
        links.delete(index);
        if (next === undefined) break;
        line.push(points.get(next)!);
        index = next;
      }
      if (line.length >= 4) paint(line);
    }
}

function nib(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  a: number,
  len: number,
  width: number,
  curve: number,
) {
  const dx = Math.cos(a) * len * 0.5,
    dy = Math.sin(a) * len * 0.5;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x - dx, y - dy);
  ctx.quadraticCurveTo(x - dy * curve, y + dx * curve, x + dx, y + dy);
  ctx.stroke();
}

function keyLines(opts: Drawing) {
  const { ctx, random, source, size, face } = opts;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const field = patches(source, Math.max(1.8, (face ? 2.7 : 4.6) * size));
  for (const level of [57, 106, 158, 201]) {
    contours(field, level, (line) => {
      const n = line.length;
      if (n < 7 && random() < 0.84) return;
      ctx.lineWidth = Math.max(
        0.52,
        (0.65 + random() * 0.78 + Math.min(n / 76, 1.08)) * size,
      );
      ctx.globalAlpha = (level > 160 ? 0.46 : 0.74) * (0.7 + random() * 0.3);
      const jitter = 1.1 * size;
      ctx.beginPath();
      ctx.moveTo(line[0][0], line[0][1]);
      for (let i = 1; i < n; i++) {
        const [x, y] = line[i],
          [px, py] = line[i - 1];
        if (random() < 0.055) ctx.moveTo(x, y);
        else
          ctx.quadraticCurveTo(
            px + (random() - 0.5) * jitter,
            py + (random() - 0.5) * jitter,
            (x + px) * 0.5,
            (y + py) * 0.5,
          );
      }
      ctx.stroke();
    });
  }
  ctx.globalAlpha = 1;
}

// Steel nib. Let untouched paper supply all highlights. Clusters of parallel
// curved marks turn with the local planes; a second pass crosses only shadows.
export function penDrawing(opts: Drawing) {
  const { ctx, source, size, random, ramp, guide } = opts;
  const w = source.width,
    h = source.height;
  ctx.fillStyle = "#fcf8ea";
  ctx.fillRect(0, 0, w, h);
  const tint = guide?.strength ?? 0.15;
  ctx.strokeStyle =
    "rgb(" +
    [29, 30, 33]
      .map((n, k) => Math.round(n + (ramp[15][k] - n) * tint))
      .join(",") +
    ")";
  ctx.lineCap = "round";
  const { lum, at } = patches(source, Math.max(1.5, 4 * size));
  const slant = guide
    ? { contour: -0.94, diagonal: -0.78, horizontal: 0, vertical: Math.PI / 2 }[
        guide.direction
      ]
    : -0.94;
  for (let pass = 0; pass < 2; pass++) {
    const step = Math.max(2.7, (pass ? 5.3 : 4.5) * size);
    const pitch = step * 3.8;
    for (let y = 0; y < h + pitch; y += pitch)
      for (let x = 0; x < w + pitch; x += pitch) {
        const cx = x + (random() - 0.5) * pitch,
          cy = y + (random() - 0.5) * pitch;
        const center = lum[at(cx, cy)];
        if (center > (pass ? 101 : 192)) continue;
        const gx = lum[at(cx + pitch, cy)] - lum[at(cx - pitch, cy)];
        const gy = lum[at(cx, cy + pitch)] - lum[at(cx, cy - pitch)];
        let turn = Math.atan2(gx, -gy) - slant;
        turn -= Math.round(turn / Math.PI) * Math.PI;
        const a =
          (opts.architecture
            ? Math.abs(gx) > Math.abs(gy) * 0.6
              ? Math.PI / 2
              : 0
            : slant + turn * 0.36) +
          (pass ? 1.37 : 0) +
          0.13 * (random() - 0.5);
        const curvature = (random() - 0.5) * (opts.architecture ? 0.11 : 0.35);
        for (let j = -2; j <= 2; j++) {
          const offset = (j + random() * 0.32) * step;
          const mx = cx - offset * Math.sin(a),
            my = cy + offset * Math.cos(a);
          const darkness = clamp(
            ((pass ? 96 : 187) - lum[at(mx, my)]) / (pass ? 94 : 159),
          );
          if (random() > darkness * 1.08) continue;
          ctx.globalAlpha = 0.4 + 0.55 * darkness;
          const length = pitch * (0.39 + random() * 0.47 + darkness * 0.33);
          nib(
            ctx,
            mx,
            my,
            a + (random() - 0.5) * 0.12,
            length,
            Math.max(
              0.42,
              size * (0.48 + darkness * 0.84) * (0.6 + random() * 0.72),
            ),
            curvature,
          );
        }
      }
  }
  keyLines(opts);
}

// Print each ink as a separate set of closed shapes. A dark guard band beyond
// the trim lets silhouettes reach the edge of the paper without clipping.
export function printDrawing(opts: Drawing) {
  const { ctx, source, style, size, random, ramp, guide, face } = opts;
  const retro = style === "retro",
    modern = style === "modern";
  const colors = retro
    ? [
        "#102038",
        "#154161",
        "#147481",
        "#61bfb5",
        "#ff6c50",
        "#f7ac67",
        "#ffe9b8",
      ]
    : modern
      ? ["#191c28", "#364053", "#788190", "#c6b7a3", "#fbefd7"]
      : [
          "#162940",
          "#244665",
          "#42697e",
          "#779b9a",
          "#b5beaa",
          "#e3c999",
          "#f1dfbf",
          "#fff6dc",
        ];
  const field = patches(
    source,
    Math.max(2, (face ? 3.4 : retro ? 7 : 5.2) * size),
  );
  const { width: w, height: h } = source;
  const { cols, rows, lum } = field;
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      if (!x || !y || x === cols - 1 || y === rows - 1) lum[y * cols + x] = 0;
    }
  ctx.save();
  const margin = Math.max(field.dx, field.dy) * 2.1;
  ctx.translate(-margin, -margin);
  ctx.scale(1 + (2 * margin) / w, 1 + (2 * margin) / h);
  const plate = (i: number) => {
    const level = Math.round((255 * i) / (colors.length - 1));
    const pigments = colors[i].match(/[0-9a-f]{2}/gi)!.map((c, k) => {
      const v = parseInt(c, 16);
      return Math.round(v + (ramp[level][k] - v) * (guide?.strength ?? 0.1));
    });
    return "rgb(" + pigments.join(",") + ")";
  };
  ctx.fillStyle = plate(0);
  ctx.fillRect(0, 0, w, h);
  for (let i = 1; i < colors.length; i++) {
    const tone = ((i - 0.24) * 255) / colors.length;
    const path = new Path2D();
    contours(field, tone, (line) => {
      if (line.length < 5) return;
      const [a, b] = line.at(-1)!;
      path.moveTo((line[0][0] + a) / 2, (line[0][1] + b) / 2);
      for (let j = 0; j < line.length; j++) {
        const [x, y] = line[j],
          [u, v] = line[(j + 1) % line.length];
        if (modern) path.lineTo(x, y);
        else path.quadraticCurveTo(x, y, (x + u) / 2, (y + v) / 2);
      }
      path.closePath();
    });
    ctx.fillStyle = plate(i);
    ctx.fill(path, "evenodd");
    if (!retro && i % 2 === 1) {
      ctx.strokeStyle = colors[0];
      ctx.lineWidth = Math.max(0.6, size * (i < 4 ? 1.9 : 1));
      ctx.stroke(path);
    }
    if (retro && i % 2 === 1) {
      ctx.save();
      ctx.clip(path, "evenodd");
      ctx.globalAlpha = 0.34;
      ctx.fillStyle = plate(i - 1);
      const step = Math.max(5, 10 * size);
      ctx.beginPath();
      for (let y = 0; y < h; y += step)
        for (let x = 0; x < w; x += step) {
          const radius = step * (0.11 + random() * 0.13);
          ctx.moveTo(x + radius, y);
          ctx.arc(x, y, radius, 0, Math.PI * 2);
        }
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.restore();
}

// Subdivide large planes only where nearby samples disagree. The Bauhaus
// sheet uses orthogonal modules, the abstract sheet splits into facets.
export function geometryDrawing(opts: Drawing) {
  const { ctx, source, size, random, ramp, guide, style, face } = opts;
  const { width: w, height: h } = source;
  const straight = style === "bauhaus";
  const minSide = Math.max(6, size * (face ? 12 : straight ? 22 : 17));
  const { data, lum, at } = patches(source, minSide * 0.58);
  const inks = [
    [24, 35, 45],
    [36, 67, 106],
    [176, 63, 39],
    [192, 149, 49],
    [223, 209, 179],
    [249, 241, 218],
  ];
  function color(p: number) {
    const tone = lum[p],
      i = p * 4;
    const index = Math.min(5, Math.floor(tone / 44));
    const paint = straight ? inks[index] : [data[i], data[i + 1], data[i + 2]];
    const scale = guide?.strength ?? 0.14;
    return (
      "rgb(" +
      paint
        .map((c, k) => {
          const value = straight
            ? c
            : Math.round((tone + 1.3 * (c - tone)) / 25) * 25;
          return Math.round(
            value + (ramp[Math.round(tone)][k] - value) * scale,
          );
        })
        .join(",") +
      ")"
    );
  }
  type Point = [number, number];
  const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function facet(a: Point, b: Point, c: Point) {
    const ab = distance(a, b),
      bc = distance(b, c),
      ca = distance(c, a);
    if (bc > ab && bc >= ca) return facet(b, c, a);
    if (ca > ab) return facet(c, a, b);
    const x = (a[0] + b[0] + c[0]) / 3,
      y = (a[1] + b[1] + c[1]) / 3;
    const p = at(x, y);
    const contrast = Math.max(
      ...[a, b, c].map(([u, v]) =>
        Math.abs(lum[at(0.7 * u + 0.3 * x, 0.7 * v + 0.3 * y)] - lum[p]),
      ),
    );
    if (ab > minSide * (contrast > 24 ? 1.68 : 5.6)) {
      const ratio = 0.36 + random() * 0.28;
      const mid: Point = [
        a[0] + (b[0] - a[0]) * ratio,
        a[1] + (b[1] - a[1]) * ratio,
      ];
      facet(a, mid, c);
      facet(mid, b, c);
      return;
    }
    ctx.fillStyle = ctx.strokeStyle = color(p);
    ctx.beginPath();
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    ctx.lineTo(...c);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
  }
  if (!straight) {
    ctx.fillStyle = "#dfd2ad";
    ctx.fillRect(0, 0, w, h);
    ctx.lineJoin = "round";
    facet([0, 0], [w, 0], [w, h]);
    facet([0, 0], [0, h], [w, h]);
    return;
  }
  function tile(x: number, y: number, width: number, height: number) {
    const middle = at(x + width * 0.5, y + height * 0.5);
    const p = at(x + width * 0.22, y + height * 0.22),
      q = at(x + width * 0.78, y + height * 0.78);
    const u = at(x + width * 0.78, y + height * 0.22),
      v = at(x + width * 0.22, y + height * 0.78);
    const contrast =
      Math.max(lum[p], lum[q], lum[u], lum[v], lum[middle]) -
      Math.min(lum[p], lum[q], lum[u], lum[v], lum[middle]);
    if (
      Math.max(width, height) > minSide * 1.6 &&
      (contrast > 30 || Math.max(width, height) > minSide * 6)
    ) {
      const ratio = random() < 0.7 ? 0.5 : 0.382;
      if (width >= height) {
        tile(x, y, width * ratio, height);
        tile(x + width * ratio, y, width * (1 - ratio), height);
      } else {
        tile(x, y, width, height * ratio);
        tile(x, y + height * ratio, width, height * (1 - ratio));
      }
      return;
    }
    ctx.fillStyle = color(middle);
    ctx.fillRect(x, y, width + 0.65, height + 0.65);
    if (contrast > 28 && random() < 0.11) {
      ctx.fillStyle = color(lum[p] > lum[q] ? p : q);
      ctx.beginPath();
      ctx.arc(
        x + width / 2,
        y + height / 2,
        Math.min(width, height) * 0.46,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    } else if (width > minSide * 2 || random() < 0.19) {
      ctx.fillStyle = "#1b2733";
      ctx.fillRect(x, y, Math.max(1.2, size * 1.8), height);
    }
  }
  tile(0, 0, w, h);
}
