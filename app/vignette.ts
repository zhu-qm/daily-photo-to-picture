import { contours } from "./drawing";
import { canvas, makeBlob } from "./studio";

export function noise(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
const clip = (n: number) => Math.min(1, Math.max(0, n));
function ease(x: number) {
  const u = clip(x);
  return u * u * (3 - 2 * u);
}

function grid(image: ImageBitmap, side: number) {
  const k = side / Math.max(image.width, image.height);
  const field = canvas(
    Math.max(3, image.width * k),
    Math.max(3, image.height * k),
  );
  const { width: w, height: h } = field;
  const g = field.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = "high";
  g.drawImage(image, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let p = 0; p < lum.length; p++) {
    lum[p] = d[4 * p] * 0.299 + d[4 * p + 1] * 0.587 + d[4 * p + 2] * 0.114;
  }
  return { w, h, d, lum };
}
type Grid = ReturnType<typeof grid>;

// Estimate open background on a small grid. Travel from the outside costs
// little in a smooth field and stops at a silhouette. Never key out an entire
// colour (white fur, eye lights and pale shirts belong to the drawing too).
function ground(field: Grid, scene: boolean) {
  const { w, h, d } = field;
  const n = w * h,
    cost = new Float32Array(n).fill(Infinity);
  const horizontal = new Float32Array(n),
    vertical = new Float32Array(n);
  function step(p: number, q: number) {
    const r = d[p * 4] - d[q * 4],
      g = d[p * 4 + 1] - d[q * 4 + 1],
      b = d[p * 4 + 2] - d[q * 4 + 2];
    return 0.09 + Math.max(0, Math.sqrt((r * r + g * g + b * b) / 3) - 1.8);
  }
  for (let p = 0; p < n; p++) {
    const x = p % w,
      y = Math.floor(p / w);
    if (y === 0 || ((x === 0 || x === w - 1) && y < h * (scene ? 0.19 : 0.6)))
      cost[p] = 0;
    if (x > 0) horizontal[p] = step(p, p - 1);
    if (y > 0) vertical[p] = step(p, p - w);
  }
  for (let i = 0; i < 3; i++) {
    for (let p = 0; p < n; p++) {
      if (p % w) cost[p] = Math.min(cost[p], cost[p - 1] + horizontal[p]);
      if (p >= w) cost[p] = Math.min(cost[p], cost[p - w] + vertical[p]);
    }
    for (let p = n - 1; p >= 0; p--) {
      if (p % w < w - 1)
        cost[p] = Math.min(cost[p], cost[p + 1] + horizontal[p + 1]);
      if (p < n - w) cost[p] = Math.min(cost[p], cost[p + w] + vertical[p + w]);
    }
  }
  const keep = new Float32Array(n);
  for (let p = 0; p < n; p++) keep[p] = ease((cost[p] - 8) / 19);
  // Grow a narrow, soft safety margin across accidental gaps.
  const work = keep.slice();
  for (let pass = 0; pass < 4; pass++) {
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        const mean =
          (keep[p - 1] + keep[p + 1] + keep[p - w] + keep[p + w]) * 0.25;
        work[p] =
          pass === 0 ? Math.max(keep[p], mean) : mean * 0.75 + keep[p] * 0.25;
      }
    keep.set(work);
  }
  // If there is too little evidence for a silhouette, keep the whole scene.
  let coverage = 0;
  for (const a of keep) coverage += a;
  if (coverage < n * 0.12) keep.fill(1);
  return { keep, w, h };
}

// Turn brush colour into broad washes without averaging across sharply
// defined edges. Small marks retain their positions within each wash.
function washes({ d, w, h, lum }: Grid, radius: number) {
  const out = new Float32Array(w * h * 3);
  const offsets = [
    -radius,
    -Math.ceil(radius / 2),
    0,
    Math.ceil(radius / 2),
    radius,
  ];
  const weights = [1, 3, 4, 3, 1];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      let r = 0,
        g = 0,
        b = 0,
        mass = 0;
      for (let j = 0; j < 5; j++) {
        const yy = y + offsets[j];
        if (yy < 0 || yy >= h) continue;
        for (let i = 0; i < 5; i++) {
          const xx = x + offsets[i];
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx,
            t = (lum[q] - lum[p]) / 34;
          const weight = (weights[i] * weights[j]) / (1 + t * t * t * t);
          r += weight * d[q * 4];
          g += weight * d[q * 4 + 1];
          b += weight * d[q * 4 + 2];
          mass += weight;
        }
      }
      out[3 * p] = r / mass;
      out[3 * p + 1] = g / mass;
      out[3 * p + 2] = b / mass;
    }
  return out;
}

export async function illustrate(
  painting: Blob,
  style: string,
  tags: string[],
  focus: [number, number],
  outline?: Blob,
) {
  const subject = tags.join(" ");
  const face = /人物|人像|宠物|猫|狗|动物|合照|朋友|家庭/.test(subject);
  const vista = !face && /风光|街景|湖|山|海|城市|天际线|高楼|河/.test(subject);
  const ink = style === "ink",
    pen = style === "pen",
    wash = ink || style === "watercolor";
  const graphic = /bauhaus|abstract|retro|ukiyo|modern/.test(style);
  const im = await createImageBitmap(painting);
  let field: Grid, matte: ReturnType<typeof ground>;
  try {
    field = grid(im, face || pen ? 840 : 720);
    matte = ground(grid(im, 150), vista);
  } finally {
    im.close();
  }
  const { w, h, lum } = field;
  // Only browser-painted studies share the photo's pixel coordinates. Their
  // sketch may reuse the original shape boundaries, never its image layer.
  let guide: Float32Array | undefined;
  if (outline) {
    const reference = await createImageBitmap(outline);
    try {
      if (
        Math.abs(w * reference.height - h * reference.width) <=
        Math.max(reference.height, reference.width)
      ) {
        const sample = grid(reference, Math.max(w, h));
        if (sample.w === w && sample.h === h) {
          guide = sample.lum;
          matte = ground(grid(reference, 150), vista);
        }
      }
    } finally {
      reference.close();
    }
  }
  const fine = washes(field, 2),
    broad = washes(field, 7);
  const plate = canvas(w, h),
    g = plate.getContext("2d", { willReadFrequently: true })!;
  const paint = g.createImageData(w, h),
    out = paint.data,
    random = noise(91);
  const { w: mw, h: mh, keep } = matte;
  function protect(u: number, v: number) {
    const x = u * (mw - 1),
      y = v * (mh - 1);
    const i = Math.min(mw - 2, Math.floor(x)),
      j = Math.min(mh - 2, Math.floor(y));
    const a = x - i,
      b = y - j,
      p = j * mw + i;
    return (
      (keep[p] * (1 - a) + keep[p + 1] * a) * (1 - b) +
      (keep[p + mw] * (1 - a) + keep[p + mw + 1] * a) * b
    );
  }

  // Keep the entire motif on a continuous base. The only irregular marks
  // are in open ground or at the extreme outside of the sheet.
  const shade = new Float32Array(w * h);
  const detail = new Float32Array(w * h);
  const geometric = style === "bauhaus" || style === "abstract";
  const lineWeight = geometric
    ? 0.88
    : graphic || pen
      ? 0.46
      : face
        ? 0.24
        : 0.12;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w,
        v = (y + 0.5) / h,
        p = y * w + x;
      const fg = protect(u, v);
      const dx = Math.abs(u - 0.5) * 2,
        dy = Math.abs(v - 0.5) * 2;
      const edge = Math.min(1 - dx, 1 - dy);
      const sweep =
        0.44 * Math.sin(y * 0.119 + x * 0.014) +
        0.35 * Math.sin(x * 0.073 - y * 0.043) +
        0.21 * Math.sin(x * 0.36 + y * 0.32);
      const corner = Math.pow(dx, 3) + Math.pow(dy, 3);
      const fade = ease((1.02 - corner + 0.06 * sweep) / 0.52);
      const focusWeight =
        1 - ease(Math.hypot(u - focus[0], v - focus[1]) * 3.1);
      const base = (vista ? 0.1 : 0.0) * fade;
      const support =
        ease((v - 0.76) * 7.8) * ease((1.01 - dx + sweep * 0.03) / 0.38);
      const fringe =
        0.009 * Math.sin(x * 0.031 + y * 0.017) +
        0.009 * Math.sin(y * 0.055 - x * 0.023) +
        0.008 * Math.sin(y * 0.19 + x * 0.14) +
        0.006 * Math.sin(y * 0.88 + x * 0.31);
      const fringeWidth = 0.048 + 0.07 * ease(Math.min(dx, dy));
      const outside = ease(
        (edge + 0.005 + sweep * 0.012 + fringe * 0.78) / fringeWidth,
      );
      const alpha =
        Math.max(ease(fg), base, support, focusWeight * 0.23) *
        outside *
        (0.04 + 0.96 * ease((1.52 - corner + sweep * 0.08) / 0.6));
      const L = lum[p];
      const cross = (data: Float32Array, r: number) =>
        (data[y * w + Math.min(w - 1, x + r)] +
          data[y * w + Math.max(0, x - r)] +
          data[Math.min(h - 1, y + r) * w + x] +
          data[Math.max(0, y - r) * w + x]) *
        0.25;
      const small = L - cross(lum, 2),
        large = L - cross(lum, 6);
      const strength = ease((Math.abs(large) + Math.abs(small) - 6) / 32);
      const t = geometric ? 0.61 : graphic ? 0.87 : 0.14 + strength * 0.73;
      const rgb = p * 3;
      const mid =
        (broad[rgb] * 0.299 + broad[rgb + 1] * 0.587 + broad[rgb + 2] * 0.114) *
          (1 - t) +
        (fine[rgb] * 0.299 + fine[rgb + 1] * 0.587 + fine[rgb + 2] * 0.114) * t;
      const value = mid + (L - mid) * (0.17 + strength * 0.62);
      // Lift heavy paint shadows and draw just the dark side of an edge.
      const tone = clip(value / 255);
      const tint = pen
        ? 0
        : graphic
          ? 6
          : style === "baroque"
            ? 40
            : wash
              ? 16
              : 27;
      const lifted =
        value + tint * Math.sin(Math.PI * tone) + 12 * (1 - tone) ** 3;
      const group = graphic
        ? 0
        : (face ? 5.1 : 6.6) * Math.sin((lifted * Math.PI) / 22);
      const accent =
        Math.max(-36, Math.min(34, small * 0.35 + large * 0.43)) * strength;
      const grain = (random() + random() - 1) * 7;
      let line = 0;
      detail[p] = strength;
      if (guide) {
        const edge = guide[p] - cross(guide, 5);
        // Local luminance differences, without the colour of the photograph.
        const contrast = ease((Math.abs(edge) - 4) / 28);
        line = Math.min(71, Math.max(-78, edge * contrast * lineWeight));
        detail[p] = contrast;
      }
      const yOut = lifted - group + accent + grain + line;
      shade[p] = guide ? guide[p] : value;
      for (let k = 0; k < 3; k++) {
        const c = fine[rgb + k] * t + broad[rgb + k] * (1 - t);
        const warm = (1 - k) * (0.55 - tone) * -12;
        const colorStrength =
          (ink ? 0.88 : graphic ? 1 : 1.12) * (0.54 + 0.46 * ease(fg));
        out[4 * p + k] = yOut + (c - mid) * colorStrength + warm;
      }
      out[4 * p + 3] = 255 * alpha;
    }
  g.putImageData(paint, 0, 0);
  if (!pen) {
    // Fine descriptive lines are clipped to the paint already laid down.
    g.globalCompositeOperation = "source-atop";
    g.lineJoin = "round";
    g.lineCap = "round";
    g.strokeStyle = ink ? "#3b3730" : "#452f2b";
    for (const level of [57, 136, 205]) {
      contours(
        { lum: shade, cols: w, rows: h, dx: 1, dy: 1 },
        level,
        (line) => {
          if (line.length < 14) return;
          g.lineWidth = graphic ? 0.8 : 1.65;
          g.globalAlpha = (level > 160 ? 0.09 : 0.235) * (0.6 + random() * 0.5);
          g.beginPath();
          g.moveTo(line[0][0], line[0][1]);
          for (let i = 2; i < line.length; i += 2) {
            const [a, b] = line[i - 1],
              [x, y] = line[i];
            const k =
              Math.min(h - 1, Math.floor(b)) * w +
              Math.min(w - 1, Math.floor(a));
            if (detail[k] < 0.025) g.moveTo(x, y);
            else g.quadraticCurveTo(a, b, x, y);
          }
          g.stroke();
        },
      );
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
    // Stop at even pale pigment. A broad "almost white" key also removes
    // cream fur and light clothing if they happen to touch the margin.
    if (d[i + 3] > 35 && v < 242) return;
    d[i + 3] = Math.round(d[i + 3] * clip((253 - v) / 11));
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
