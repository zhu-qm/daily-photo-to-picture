import { bearing, type Brushwork } from "./brushwork";
import { plates, patches } from "./drawing";
import { canvas, makeBlob, focusOf, type SubjectRegion } from "./studio";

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
  return { w, h, d };
}
type Grid = ReturnType<typeof grid>;

// The box is a hint. Feather its influence in every direction so that
// neither a plain wall nor the sky can inherit a rectangular outline.
function attention(region: SubjectRegion, u: number, v: number) {
  const [l, t, r, b] = region;
  const x = (2 * u - l - r) / (r - l + 0.035);
  const y = (2 * v - t - b) / (b - t + 0.035);
  return 1 - ease((Math.hypot(x, y) - 0.78) / 0.66);
}

// Estimate open background on a small grid. Travel from the outside costs
// little in a smooth field and stops at a silhouette. Never key out an entire
// colour (white fur, eye lights and pale shirts belong to the drawing too).
function ground(
  field: Grid,
  scene: boolean,
  protectFeatures = false,
  region?: SubjectRegion,
) {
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
    // An object can continue past the frame. Seed background expansion
    // outside the selection, with one extra cell for downsampling bleed.
    const marked =
      region &&
      x + 2 >= w * region[0] &&
      x - 1 <= w * region[2] &&
      y + 2 >= h * region[1] &&
      y - 1 <= h * region[3];
    if (
      !marked &&
      (y === 0 || ((x === 0 || x === w - 1) && y < h * (scene ? 0.19 : 0.6)))
    )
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
  for (let p = 0; p < n; p++) {
    const priority = region
      ? attention(region, ((p % w) + 0.5) / w, (Math.floor(p / w) + 0.5) / h)
      : 0;
    // Lower the silhouette threshold for weak edges, but leave smooth
    // backgrounds transparent even inside a hand-picked area.
    keep[p] = ease((cost[p] - 8 + 2 * priority) / (19 - 15 * priority));
  }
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
  // Smoothing must not thin a well-supported ear tip or fingertip.
  // Restore the core of the silhouette while leaving its soft rim in place.
  if (protectFeatures) {
    for (let p = 0; p < n; p++) {
      if (cost[p] >= 27) keep[p] = Math.max(keep[p], 0.98);
    }
  }
  // If there is too little evidence for a silhouette, keep the whole scene.
  let coverage = 0,
    supported = 0;
  for (let p = 0; p < n; p++) {
    coverage += keep[p];
    if (
      region &&
      keep[p] > 0.65 &&
      attention(region, ((p % w) + 0.5) / w, (Math.floor(p / w) + 0.5) / h) >
        0.5
    )
      supported++;
  }
  // A small, deliberately selected object can be the entire foreground.
  if (coverage < n * 0.12 && supported < 3) keep.fill(1);
  return { keep, w, h };
}

// A small island against the sky can be the subject. Judge each component
// by support and colour contrast, independently of its place in the frame.
// Only a few weak, isolated pixels may be discarded. Protect distinct motifs
// from the ornamental fade, which otherwise erases them at the corners.
function landscapeMotifs(
  matte: ReturnType<typeof ground>,
  focus: [number, number],
) {
  const { w, h, keep } = matte;
  const seen = new Uint8Array(keep.length);
  const protectedArea = new Float32Array(keep.length);
  const queue = new Int32Array(keep.length);
  for (let start = 0; start < keep.length; start++) {
    if (seen[start] || keep[start] < 0.42) continue;
    let count = 0,
      peak = 0,
      focused = false,
      touchesEdge = false;
    function add(p: number) {
      if (!seen[p] && keep[p] >= 0.42) {
        seen[p] = 1;
        queue[count++] = p;
      }
    }
    add(start);
    for (let i = 0; i < count; i++) {
      const p = queue[i],
        x = p % w,
        y = Math.floor(p / w);
      peak = Math.max(peak, keep[p]);
      if (Math.hypot((x + 0.5) / w - focus[0], (y + 0.5) / h - focus[1]) < 0.12)
        focused = true;
      // The outermost sky row is always clear in ground(). Keep the
      // normal soft paper edge for cropped shapes such as overhanging foliage.
      if (y <= 1 || y === h - 1 || x <= 1 || x >= w - 2) touchesEdge = true;
      if (x > 0) add(p - 1);
      if (x < w - 1) add(p + 1);
      if (y > 0) add(p - w);
      if (y < h - 1) add(p + w);
    }
    const speck = count <= 3 && peak < 0.78 && !focused;
    const isolated =
      (!touchesEdge || focused) &&
      count < keep.length * 0.32 &&
      (focused || peak >= 0.78 || count >= 6);
    for (let i = 0; i < count; i++) {
      const p = queue[i];
      if (speck) keep[p] = 0;
      // Recover the narrow rim lost when the coarse mask was smoothed.
      else if (isolated) protectedArea[p] = Math.min(1, keep[p] * 1.5);
    }
  }
  return protectedArea;
}

// Draw a fresh set of shapes at book-illustration scale. Sample colours solely
// from the finished painting. Each ink has a light and a shadow colour, pooled
// over the work so that small isolated flecks do not become separate objects.
function miniature(
  im: ImageBitmap,
  w: number,
  h: number,
  style: string,
  face: boolean,
  region?: SubjectRegion,
  hand?: Brushwork | null,
) {
  const source = canvas(w, h),
    photo = source.getContext("2d")!;
  photo.fillStyle = "#fff";
  photo.fillRect(0, 0, w, h);
  photo.imageSmoothingQuality = "high";
  photo.drawImage(im, 0, 0, w, h);
  const graphic = /bauhaus|abstract|modern/.test(style);
  const ink = style === "ink",
    pen = style === "pen",
    wash = style === "watercolor";
  const field = patches(
    source,
    Math.max(w, h) / (face ? 414 : pen ? 270 : graphic ? 103 : 150),
  );
  const { lum, data, cols, rows } = field;
  const levels = pen
    ? [121, 176, 219]
    : graphic
      ? [52, 97, 136, 179, 212]
      : ink
        ? [54, 102, 157, 201]
        : [38, 74, 108, 139, 170, 197, 226];
  const palette = Array.from({ length: levels.length + 1 }, (_, i) => {
    const mid = Math.round(((levels[i - 1] ?? 0) + (levels[i] ?? 255)) * 0.5);
    return "rgb(" + [mid + 3, mid, mid - 5].join(",") + ")";
  });
  const plate = canvas(w, h),
    g = plate.getContext("2d", { willReadFrequently: true })!;
  g.fillStyle = palette[0];
  g.fillRect(0, 0, w, h);
  g.lineJoin = g.lineCap = "round";
  const tol = face ? 0.59 : graphic ? 7.4 : pen ? 1.15 : 2.45;
  plates(
    field,
    levels,
    tol,
    (hand ? hand.motion === "grid" : style === "bauhaus") && !face
      ? "grid"
      : graphic && hand?.motion !== "curve"
        ? "cut"
        : "curve",
    (path, i) => {
      g.fillStyle = palette[i + 1];
      g.fill(path, "evenodd");
      if ((!graphic && i % 2 === 0) || pen) {
        g.save();
        g.strokeStyle = palette[0];
        g.globalAlpha = pen
          ? 0.82
          : style === "ukiyo" || ink
            ? 0.49
            : wash
              ? 0.11
              : 0.24;
        g.lineWidth = face ? 1.3 : (pen ? 1.6 : 2.2) * (hand?.width ?? 1);
        g.stroke(path);
        g.restore();
      }
    },
  );
  // A colour note belongs to a particular plane. Keep neighbouring colours
  // separate even when fur, wood and sky have the same value. Paint short
  // strokes at the scale of the drawing instead of enlarging photo edges.
  const random = noise(2741);
  const planes = g.getImageData(0, 0, w, h);
  const vivid =
    style === "impression" || style === "post" || style === "impasto";
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = field.at(x, y);
      const i = (y * w + x) * 4;
      const flat = planes.data[i + 1];
      const l = lum[p];
      const priority = region ? attention(region, x / w, y / h) : 0;
      const tone =
        (face ? 0.66 : pen ? 0.45 : graphic ? 0.27 : 0.23) +
        priority * (face ? 0.1 : 0.18);
      const v = flat * (1 - tone) + l * tone;
      const lift = pen
        ? 0
        : graphic
          ? 4
          : style === "baroque"
            ? face
              ? 12
              : 34
            : 17;
      const light = v + lift * Math.sin((v * Math.PI) / 255);
      for (let k = 0; k < 3; k++) {
        const hue = (data[4 * p + k] - l) * (graphic ? 1 : 1.16);
        planes.data[i + k] =
          light + (pen ? 0 : Math.round(hue / 8) * 8) + (1 - k) * 4;
      }
    }
  g.putImageData(planes, 0, 0);
  if (!graphic && !pen) {
    g.lineCap =
      style === "impasto" ||
      hand?.motion === "facet" ||
      hand?.motion === "plane"
        ? "square"
        : "round";
    const step = face ? 2 : 3;
    for (let y = step; y < rows - step; y += step)
      for (let x = step; x < cols - step; x += step) {
        const p = y * cols + x;
        const ax = lum[p + step] - lum[p - step],
          ay = lum[p + step * cols] - lum[p - step * cols];
        const diff = Math.hypot(ax, ay);
        if (diff < (wash ? 34 : 20) && (!vivid || random() > 0.28)) continue;
        const tangent = Math.atan2(ax, -ay);
        const base = tangent + (random() - 0.5) * 0.46;
        const gesture = !face && hand && diff < 55;
        const a = gesture
          ? bearing(
              hand.motion,
              base,
              x / cols,
              y / rows,
              0.79,
              random() * 2 - 1,
              tangent,
              diff / 65,
              false,
            )
          : base;
        const u = x * field.dx,
          v = y * field.dy;
        const len =
          field.dx *
          (1.2 + random() * (vivid ? 2.4 : 1.4)) *
          (gesture ? (hand.motion === "dot" ? 0.1 : hand.length) : 1);
        const dx = Math.cos(a) * len,
          dy = Math.sin(a) * len;
        const shift = (vivid ? 31 : 11) * (random() - 0.33);
        g.strokeStyle =
          "rgb(" +
          [0, 1, 2].map((k) => Math.round(data[p * 4 + k] + shift)).join(",") +
          ")";
        g.globalAlpha = wash ? 0.26 : vivid ? 0.66 : 0.37;
        g.lineWidth =
          field.dx * (vivid ? 1.5 : 0.75) * (gesture ? hand.width : 1);
        g.beginPath();
        g.moveTo(u - dx, v - dy);
        const bend = gesture ? 0.29 * hand.bend : 0.23;
        g.quadraticCurveTo(u - dy * bend, v + dx * bend, u + dx, v + dy);
        g.stroke();
      }
    g.globalAlpha = 1;
  }
  return plate;
}

export async function illustrate(
  painting: Blob,
  style: string,
  tags: string[],
  automatic: [number, number],
  outline?: Blob,
  region?: SubjectRegion,
  hand?: Brushwork | null,
) {
  const focus = focusOf(region, automatic);
  const subject = tags.join(" ");
  const face = /人物|人像|宠物|猫|狗|动物|合照|朋友|家庭|保留细节/.test(
    subject,
  );
  const vista = !face && /风光|街景|湖|山|海|城市|天际线|高楼|河/.test(subject);
  const im = await createImageBitmap(painting);
  const side = face ? 840 : 720;
  const w = Math.max(
    3,
    Math.round((im.width * side) / Math.max(im.width, im.height)),
  );
  const h = Math.max(
    3,
    Math.round((im.height * side) / Math.max(im.width, im.height)),
  );
  let plate: HTMLCanvasElement, matte: ReturnType<typeof ground>;
  try {
    plate = miniature(im, w, h, style, face, region, hand);
    matte = ground(grid(im, 150), vista, face, region);
  } finally {
    im.close();
  }
  // A registered source can protect the silhouette. Only its coarse exterior
  // opacity is used. No source values or contours enter the illustration.
  if (outline) {
    const reference = await createImageBitmap(outline);
    try {
      if (
        Math.abs(w * reference.height - h * reference.width) <=
        Math.max(reference.height, reference.width)
      )
        matte = ground(grid(reference, 150), vista, face, region);
    } finally {
      reference.close();
    }
  }
  const g = plate.getContext("2d")!;
  const paint = g.getImageData(0, 0, w, h),
    out = paint.data;
  const { w: mw, h: mh, keep } = matte;
  const motifs = vista ? landscapeMotifs(matte, focus) : undefined;
  function protect(u: number, v: number, mask: Float32Array) {
    const x = u * (mw - 1),
      y = v * (mh - 1);
    const i = Math.min(mw - 2, Math.floor(x)),
      j = Math.min(mh - 2, Math.floor(y));
    const a = x - i,
      b = y - j,
      p = j * mw + i;
    return (
      (mask[p] * (1 - a) + mask[p + 1] * a) * (1 - b) +
      (mask[p + mw] * (1 - a) + mask[p + mw + 1] * a) * b
    );
  }

  // Vary the length of individual bristles in the narrow perimeter only.
  // Separate the horizontal and vertical ends to avoid a repeated diagonal comb.
  const random = noise(11939);
  function fringeProfile(length: number) {
    const offsets = new Float32Array(length);
    let slow = 0,
      fast = 0;
    for (let i = 0; i < length; i++) {
      slow = 0.95 * slow + (random() - 0.5) * 0.011;
      fast = 0.56 * fast + (random() - 0.5) * 0.012;
      offsets[i] = slow + fast;
    }
    return offsets;
  }
  const ends = fringeProfile(w),
    sides = fringeProfile(h);
  // Keep the entire motif on a continuous base. The only irregular marks
  // are in open ground or at the extreme outside of the sheet.
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w,
        v = (y + 0.5) / h,
        p = y * w + x;
      const fg = protect(u, v, keep);
      const dx = Math.abs(u - 0.5) * 2,
        dy = Math.abs(v - 0.5) * 2;
      const edge = Math.min(1 - dx, 1 - dy);
      const sweep =
        0.48 * Math.sin(y * 0.089 + x * 0.014) +
        0.41 * Math.sin(x * 0.061 - y * 0.043);
      const corner = Math.pow(dx, 3) + Math.pow(dy, 3);
      const fade = ease((1.02 - corner + 0.06 * sweep) / 0.52);
      const focusWeight =
        1 - ease(Math.hypot(u - focus[0], v - focus[1]) * 3.1);
      const base = (vista ? 0.042 : 0.0) * fade;
      const support =
        ease((v - 0.76) * 7.8) * ease((1.01 - dx + sweep * 0.03) / 0.38);
      const fringe = dx > dy ? sides[y] : ends[x];
      const fringeWidth = 0.037 + 0.055 * ease(Math.min(dx, dy));
      const outside = ease(
        (edge + 0.005 + sweep * 0.012 + fringe * 0.78) / fringeWidth,
      );
      const alpha =
        Math.max(ease(fg), base, support, face ? 0 : focusWeight * 0.23) *
        outside *
        (0.04 + 0.96 * ease((1.52 - corner + sweep * 0.08) / 0.6)) *
        (vista
          ? Math.max(focusWeight, ease((1.15 - corner + 0.11 * sweep) / 0.59))
          : 1);
      const motif = motifs ? ease(protect(u, v, motifs)) : 0;
      // Protect the subject against decorative fading without reviving the
      // background. Retain a narrow dry-brush edge around the sheet.
      const priority = region
        ? attention(region, u, v) *
          fg *
          ease((edge + 0.004 + sweep * 0.008 + fringe * 0.3) / 0.034)
        : 0;
      out[4 * p + 3] = 255 * Math.max(alpha, motif, priority);
    }
  g.putImageData(paint, 0, 0);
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
