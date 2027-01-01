import type { Brushwork } from "./brushwork";
import {
  canvas,
  regionWeight,
  type SubjectRegion,
  type PaintGuide,
} from "./studio";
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
  hand?: Brushwork | null;
  region?: SubjectRegion;
  ctx: CanvasRenderingContext2D;
  source: HTMLCanvasElement;
  size: number;
  random: () => number;
  ramp: number[][];
  guide?: PaintGuide;
  style: string;
  face: boolean;
  architecture: boolean;
  harmonize: boolean;
  stylize: boolean;
  expression: number;
  fidelity: number;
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
  const field = patches(
    source,
    Math.max(
      1.8,
      (face ? 2.3 : opts.architecture ? 7.3 : 6.4) *
        size *
        (1.3 - 0.55 * opts.fidelity),
    ),
  );
  for (const level of face ? [46, 90, 142, 188] : [72, 131, 187]) {
    contours(field, level, (line) => {
      const minPath =
        (opts.architecture ? 20 : 15) *
        (1.35 - 0.62 * opts.fidelity + 0.15 * opts.expression);
      if (!face && line.length < minPath) return;
      if (!face)
        line = corners(
          line,
          (opts.architecture ? 2.8 : 1.9) * size * (1.6 - opts.fidelity),
        );
      if (line.length < 2) return;
      const n = line.length;
      ctx.lineWidth = Math.max(
        0.52,
        (1.05 + random() * 1.17 + Math.min(n / 30, 1.44)) *
          size *
          (0.8 + 0.55 * opts.expression) *
          (opts.hand?.width ?? 1),
      );
      ctx.globalAlpha = (level > 160 ? 0.53 : 0.94) * (0.77 + random() * 0.23);
      const jitter = (0.6 + opts.expression) * size * (opts.hand?.bend ?? 1);
      ctx.beginPath();
      ctx.moveTo(line[0][0], line[0][1]);
      for (let i = 1; i < n; i++) {
        const [x, y] = line[i],
          [px, py] = line[i - 1];
        if (
          random() <
          (level > 160 ? 0.075 : 0.016) *
            (opts.hand?.motion === "dry"
              ? 2.5
              : opts.hand?.motion === "arc"
                ? 0.34
                : 1)
        )
          ctx.moveTo(x, y);
        else
          ctx.quadraticCurveTo(
            px + (random() - 0.5) * jitter,
            py + (random() - 0.5) * jitter,
            (x + px) * 0.5,
            (y + py) * 0.5,
          );
      }
      ctx.lineTo(line[n - 1][0], line[n - 1][1]);
      ctx.stroke();
    });
  }
  ctx.globalAlpha = 1;
}

// Re-ink small shapes lost to hatching or broad printing plates. Use the
// same ink as the current medium, so the extra detail stays part of the drawing.
function detailLines({ region, source, ctx, size }: Drawing) {
  if (!region) return;
  const field = patches(source, Math.max(1.5, size * 2.8));
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.lineWidth = Math.max(0.8, size * 1.55);
  for (const level of [62, 115, 173]) {
    contours(field, level, (line) => {
      if (line.length < 4 || line.length > 85) return;
      const [x, y] = line[Math.floor(line.length / 2)];
      const priority = regionWeight(
        region,
        x / source.width,
        y / source.height,
      );
      if (!priority) return;
      ctx.globalAlpha = priority * (level < 120 ? 0.74 : 0.4);
      ctx.beginPath();
      ctx.moveTo(line[0][0], line[0][1]);
      for (const [px, py] of line.slice(1)) ctx.lineTo(px, py);
      ctx.stroke();
    });
  }
  ctx.restore();
}

// Steel nib. Let untouched paper supply all highlights. Clusters of parallel
// curved marks turn with the local planes; a second pass crosses only shadows.
export function penDrawing(opts: Drawing) {
  const { ctx, source, size, random, ramp, guide, hand } = opts;
  const w = source.width,
    h = source.height;
  ctx.fillStyle = "#fcf8ea";
  ctx.fillRect(0, 0, w, h);
  const tint =
    (guide?.strength ?? 0.15) *
    (opts.harmonize ? 0.25 : 1) *
    (opts.stylize ? 0.55 : 1);
  ctx.strokeStyle =
    "rgb(" +
    (opts.harmonize ? [43, 38, 34] : [29, 30, 33])
      .map((n, k) => Math.round(n + (ramp[15][k] - n) * tint))
      .join(",") +
    ")";
  ctx.lineCap = "round";
  const { lum, at } = patches(source, Math.max(1.5, 4 * size));
  const slant = guide
    ? { contour: -0.94, diagonal: -0.78, horizontal: 0, vertical: Math.PI / 2 }[
        guide.direction
      ]
    : opts.stylize
      ? -0.79
      : -0.94;
  for (let pass = 0; pass < 2; pass++) {
    const step = Math.max(
      2.7,
      (pass ? 7.6 : 6.9) *
        size *
        (1.23 - 0.35 * opts.expression) *
        (hand?.spacing ?? 1),
    );
    const pitch = step * 3.8;
    for (let y = 0; y < h + pitch; y += pitch)
      for (let x = 0; x < w + pitch; x += pitch) {
        const cx = x + (random() - 0.5) * pitch,
          cy = y + (random() - 0.5) * pitch;
        const center = lum[at(cx, cy)];
        if (center > (pass ? 57 : opts.architecture ? 97 : 114)) continue;
        const gx = lum[at(cx + pitch, cy)] - lum[at(cx - pitch, cy)];
        const gy = lum[at(cx, cy + pitch)] - lum[at(cx, cy - pitch)];
        if (!pass && center > 83 && Math.abs(gx) + Math.abs(gy) < 18) continue;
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
        const curvature =
          (random() - 0.5) *
          (opts.architecture ? 0.11 : 0.35) *
          (hand?.bend ?? 1);
        for (let j = -2; j <= 2; j++) {
          const offset = (j + random() * 0.32) * step;
          const mx = cx - offset * Math.sin(a),
            my = cy + offset * Math.cos(a);
          const darkness = clamp(
            ((pass ? 85 : 157) - lum[at(mx, my)]) / (pass ? 68 : 124),
          );
          if (random() > darkness * 1.08) continue;
          ctx.globalAlpha = 0.47 + 0.52 * darkness;
          // Stop the hatching at the edge of the shadow.
          const edge = Math.abs(gx) + Math.abs(gy);
          const length =
            pitch *
            (hand?.length ?? 1) *
            (0.38 + random() * 0.48 + darkness * 0.33) *
            (edge > 78 ? 1 - 0.47 * opts.fidelity : 1);
          if (hand?.motion === "cross" && random() < 0.22) {
            ctx.beginPath();
            ctx.arc(mx, my, size * (0.8 + darkness), 0, 2 * Math.PI);
            ctx.fillStyle = ctx.strokeStyle;
            ctx.fill();
            continue;
          }
          nib(
            ctx,
            mx,
            my,
            a + (random() - 0.5) * 0.12,
            length,
            Math.max(
              0.42,
              size *
                (0.93 + darkness * 1.55) *
                (0.66 + random() * 0.72) *
                (hand?.width ?? 1),
            ),
            curvature,
          );
        }
      }
  }
  keyLines(opts);
  detailLines(opts);
}

// Keep only turns with enough displacement to change the silhouette.
// A stack avoids recursion on long shorelines.
function corners(line: number[][], tolerance: number) {
  if (tolerance <= 0) return line;
  const last = line.length - 1;
  const stack = [[0, last]];
  const keep = new Uint8Array(line.length);
  keep[0] = keep[last] = 1;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [x, y] = line[a],
      dx = line[b][0] - x,
      dy = line[b][1] - y;
    let far = -1,
      d = tolerance ** 2;
    for (let i = a + 1; i < b; i++) {
      const u = line[i][0] - x,
        v = line[i][1] - y;
      const t = clamp((u * dx + v * dy) / (dx * dx + dy * dy || 1));
      const dist = (u - t * dx) ** 2 + (v - t * dy) ** 2;
      if (dist > d) {
        d = dist;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

// Pad the field with one unprinted cell so paths close beyond the image
// boundary. No zoom or translation of the subject is needed.
export function plates(
  field: ReturnType<typeof patches>,
  levels: number[],
  tolerance: number,
  geometry: "curve" | "cut" | "grid",
  draw: (path: Path2D, i: number) => void,
) {
  const { cols: w, rows: h, dx, dy } = field;
  const lum = new Float32Array((w + 2) * (h + 2));
  for (let y = 0; y < h; y++)
    lum.set(field.lum.subarray(y * w, (y + 1) * w), (y + 1) * (w + 2) + 1);
  const padded = { cols: w + 2, rows: h + 2, lum, dx, dy };
  for (const [i, level] of levels.entries()) {
    const path = new Path2D();
    contours(padded, level, (line) => {
      // Preserve the corners outside the page so there are no cut-off borders.
      const points = corners(line, tolerance);
      if (points.length < 3) return;
      if (geometry === "grid") {
        // Align near-parallel sides to a common grid, retaining strong
        // diagonals rather than subdividing the image into square tiles.
        for (let j = 0; j < points.length; j++) {
          const a = points[j],
            b = points[(j + 1) % points.length];
          const u = Math.abs(a[0] - b[0]),
            v = Math.abs(a[1] - b[1]);
          if (u > 2.2 * v) a[1] = b[1] = (a[1] + b[1]) / 2;
          if (v > 2.2 * u) a[0] = b[0] = (a[0] + b[0]) / 2;
        }
      }
      const [a, b] = points.at(-1)!;
      path.moveTo((points[0][0] + a) / 2 - dx, (points[0][1] + b) / 2 - dy);
      for (let j = 0; j < points.length; j++) {
        const [x, y] = points[j],
          [u, v] = points[(j + 1) % points.length];
        if (
          geometry !== "curve" ||
          x < dx * 2 ||
          y < dy * 2 ||
          x >= w * dx ||
          y >= h * dy
        )
          path.lineTo(x - dx, y - dy);
        else
          path.quadraticCurveTo(
            x - dx,
            y - dy,
            (x + u) / 2 - dx,
            (y + v) / 2 - dy,
          );
      }
      path.closePath();
    });
    draw(path, i);
  }
}

export function printDrawing(opts: Drawing) {
  const { ctx, source, style, size, random, ramp, guide, face, hand } = opts;
  const { width: w, height: h } = source;
  const retro = style === "retro",
    modern = style === "modern",
    grid = style === "bauhaus",
    facets = style === "abstract",
    wood = style === "ukiyo";
  const colors = grid
    ? ["#192432", "#234d79", "#c03e29", "#eab64b", "#f7edcf"]
    : facets
      ? [
          "#1d2338",
          "#443f62",
          "#406a80",
          "#7ca7aa",
          "#d99574",
          "#f2c994",
          "#fff1cc",
        ]
      : modern
        ? ["#1a1c23", "#596174", "#cfb89d", "#fbf0d8"]
        : retro
          ? ["#112442", "#175069", "#209eac", "#ff7556", "#ffc275", "#fff0c9"]
          : [
              "#162637",
              "#244765",
              "#467383",
              "#81a59e",
              "#c6bf96",
              "#e6cfaa",
              "#faf1cf",
            ];
  const angular = modern || grid || facets;
  const axes = hand ? hand.motion === "grid" : grid;
  const curves = hand?.motion === "curve";
  const { expression, fidelity } = opts;
  const grouping = face
    ? 1.09 - 0.18 * fidelity
    : (1.04 + 0.52 * expression - 0.62 * fidelity) * (hand?.spacing ?? 1);
  const field = patches(
    source,
    Math.max(1, size * (face ? 1.95 : grid ? 9 : angular ? 7 : 5.5) * grouping),
  );
  const { lum, cols } = field;
  const palette = colors.map((color, i) => {
    const level = Math.round((255 * i) / (colors.length - 1));
    const pigments = color.match(/[0-9a-f]{2}/gi)!.map((c, k) => {
      const v = parseInt(c, 16);
      const tint =
        (guide?.strength ?? 0.16) * (1.36 - 0.76 * expression) +
        (opts.harmonize ? 0.21 : 0) +
        (opts.stylize ? 0.11 : 0);
      return Math.round(v + (ramp[level][k] - v) * tint);
    });
    return "rgb(" + pigments.join(",") + ")";
  });
  // Separate chromatic planes that share the same brightness. Let the
  // longest uninterrupted bands govern the geometry, never a pixel lattice.
  for (let p = 0; p < lum.length; p++) {
    const warm = field.data[4 * p] - field.data[4 * p + 2];
    if (opts.architecture) lum[p] = clamp((lum[p] - 102) * 1.44 + 103, 255);
    if (wood) lum[p] += warm * 0.23;
    if (retro) lum[p] += warm * (face ? 0.23 : 0.22 + 0.32 * expression);
    if (facets) lum[p] += warm * 0.37 + 26 * ((p % cols) / cols - 0.5);
    if (grid) lum[p] += warm * (0.26 + 0.38 * expression);
    if (face && lum[p] < 75) lum[p] = Math.max(0, lum[p] * 1.5 - 21);
  }
  const tol =
    size *
    (face ? 0.96 : grid ? 20 : facets ? 13 : modern ? 8 : retro ? 4 : 2.8) *
    (opts.architecture ? 0.72 : 1) *
    grouping *
    (face ? 1 : (hand?.length ?? 1)) *
    (face ? 1 : 1.12 + expression * 0.35 - fidelity * 0.54);
  const levels = colors
    .slice(1)
    .map((_, i) => ((i + 0.63) * 255) / colors.length);
  ctx.fillStyle = palette[0];
  ctx.fillRect(0, 0, w, h);
  ctx.lineJoin = "round";
  plates(
    field,
    levels,
    tol,
    axes && !face ? "grid" : curves ? "curve" : angular ? "cut" : "curve",
    (path, i) => {
      ctx.fillStyle = palette[i + 1];
      if (wood && i >= 2) {
        const wash = ctx.createLinearGradient(0, 0, 0, h * 0.63);
        wash.addColorStop(
          0,
          palette[Math.max(1, i - (hand && hand.softness < 0.4 ? 0 : 2))],
        );
        wash.addColorStop(0.63, palette[i + 1]);
        ctx.fillStyle = wash;
      }
      ctx.fill(path, "evenodd");
      // Reserve the dark key block for the principal shapes. Stroking
      // every tonal step makes e.g. clouds look like a contour map.
      if (
        (wood && (i === 0 || i === 2 || i === 4)) ||
        ((grid || axes) && i === 0)
      ) {
        ctx.strokeStyle = palette[0];
        ctx.lineWidth = Math.max(
          0.67,
          size *
            (grid || axes ? 4.5 : i === 0 ? 3.9 : i === 2 ? 2.2 : 1.1) *
            (hand?.width ?? 1) *
            (0.68 + 0.65 * expression),
        );
        ctx.stroke(path);
      }
      if (
        (retro && (i === 0 || i === 2)) ||
        (modern && !curves && i % 2 === 0)
      ) {
        ctx.save();
        ctx.clip(path, "evenodd");
        ctx.globalAlpha = (modern ? 0.47 : 0.44) * (0.55 + 0.76 * expression);
        ctx.fillStyle = ctx.strokeStyle = palette[i];
        const step = Math.max(
          5,
          (retro ? 12 : 9) * size * (0.84 + 0.5 * expression),
        );
        ctx.beginPath();
        for (let y = 0; y < h; y += step) {
          if (modern) {
            ctx.lineWidth = 1.9 * size * (hand?.width ?? 1);
            ctx.moveTo(0, y * 2);
            ctx.lineTo(w, y * 2 - (axes ? 0 : h));
            continue;
          }
          for (let x = 0; x < w; x += step) {
            // Follow the value of this plane rather than a uniform screen.
            const depth = clamp(
              (levels[i + 1] - lum[field.at(x, y)]) /
                (levels[i + 1] - levels[i]),
            );
            const radius = step * (0.07 + 0.24 * depth + random() * 0.035);
            ctx.moveTo(x + radius, y);
            ctx.arc(x, y, radius, 0, Math.PI * 2);
          }
        }
        if (modern) ctx.stroke();
        else ctx.fill();
        ctx.restore();
      }
    },
  );
  if (face) {
    // Restore small drawn features that a limited set of printing plates loses.
    ctx.strokeStyle = palette[0];
    ctx.lineJoin = ctx.lineCap = "round";
    for (const level of [34, 65, 96, 142, 188]) {
      contours(field, level, (line) => {
        if (line.length > 100 || line.length < 4) return;
        ctx.lineWidth = Math.max(1, size * (level < 99 ? 2.2 : 1.3));
        ctx.globalAlpha = level < 99 ? 0.86 : 0.52;
        ctx.beginPath();
        ctx.moveTo(line[0][0], line[0][1]);
        for (const [x, y] of line.slice(1)) ctx.lineTo(x, y);
        ctx.stroke();
      });
    }
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = palette[0];
  detailLines(opts);
}
